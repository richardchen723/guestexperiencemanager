"""Bounded CSV preview/commit and replay-safe agent intake. No network calls."""
from collections import defaultdict
import csv
import io
import json
from sqlalchemy import select
from . import validation as v
from .models import Intake, Deal

LEGACY_COLUMNS = ('title','owner_name','contact_name','email','phone','property_name','address','market','source_reference')

COLUMNS = ('owner_name','phone','email','property_address','bedrooms','bathrooms','amenities',
           'salesperson','lead_status','lead_source','source_evidence_url','internal_notes')


def template_csv():
    output = io.StringIO(newline='')
    csv.writer(output).writerow(COLUMNS)
    return output.getvalue()


def create_row(service, values, source_id=None):
    if '_caller_csv' not in values:
        return service.create({**values, 'source_id': source_id})
    row = values['_caller_csv']
    assigned = None
    if row.get('salesperson'):
        candidate = row['salesperson'].strip()
        matches = [u['id'] for u in service.users.values()
                   if str(u['id']) == candidate or u['name'].casefold() == candidate.casefold()]
        if len(matches) != 1:
            raise v.SalesError('Salesperson must match one eligible team member name or ID.')
        assigned = matches[0]
    bedrooms = None
    if row.get('bedrooms'):
        try: bedrooms = int(row['bedrooms'])
        except ValueError: raise v.SalesError('Bedrooms must be a whole number from 0 to 100.') from None
    status = (row.get('lead_status') or 'New').strip().casefold()
    statuses = {label.casefold(): key for key, label in v.LEAD_STATUSES.items()}
    statuses.update({key: key for key in v.LEAD_STATUSES})
    if status not in statuses:
        raise v.SalesError('Lead status must be New, Contacted, Qualified, or Closed/Lost.')
    return service.capture_lead({
        'owner_name': row.get('owner_name'), 'phone': row.get('phone'), 'email': row.get('email'),
        'address': row.get('property_address'), 'bedrooms': bedrooms, 'bathrooms': row.get('bathrooms'),
        'amenities': [a.strip() for a in (row.get('amenities') or '').split('|') if a.strip()],
        'assigned_user_id': assigned, 'lead_status': statuses[status],
        'source_name': row.get('lead_source') or 'Manual entry',
        'source_id': None if row.get('lead_source') else source_id,
        'source_reference': row.get('source_evidence_url'), 'internal_notes': row.get('internal_notes'),
    })


def parse_csv(content):
    content = v.string(content, 'CSV', 500000, True)
    reader = csv.DictReader(io.StringIO(content.lstrip('\ufeff')))
    headers = reader.fieldnames or []
    legacy = 'title' in headers
    allowed = LEGACY_COLUMNS if legacy else COLUMNS
    required = 'title' if legacy else 'owner_name'
    if not headers or len(set(headers)) != len(headers) or set(headers) - set(allowed) or required not in headers:
        raise v.SalesError('CSV needs an owner_name column and only the supported columns: '+', '.join(COLUMNS))
    rows = []
    for number, row in enumerate(reader, 2):
        if number > 201: raise v.SalesError('Import at most 200 rows at a time.')
        if None in row: raise v.SalesError(f'Row {number} has extra values.')
        if not any(row.values()): continue
        if not legacy:
            rows.append((number, {'_caller_csv': {k: (val or '').strip() for k, val in row.items()}}))
            continue
        data = {'title':row.get('title'), 'source_reference':row.get('source_reference')}
        if row.get('owner_name'): data['account'] = {'name':row['owner_name']}
        if any(row.get(k) for k in ('contact_name','email','phone')):
            data['contacts'] = [{'name':row.get('contact_name'), 'email':row.get('email'), 'phone':row.get('phone')}]
        if any(row.get(k) for k in ('property_name','address','market')):
            data['properties'] = [{'name':row.get('property_name'), 'address':row.get('address'), 'market':row.get('market')}]
        rows.append((number, data))
    if not rows: raise v.SalesError('The CSV contains no data rows.')
    return rows


def preview(service, data):
    v.fields(data, {'csv','source_id'})
    source_id = v.integer(data.get('source_id'), 'Source', optional=True)
    rows = []
    file_matches = defaultdict(list)
    for number, values in parse_csv(data.get('csv')):
        nested = service.db.begin_nested()
        try:
            result = create_row(service, values, source_id)
            matches = service.deal_duplicates(result['id'])
            keys = {('owner', v.normalized(result['account_name']))}
            for contact in result['contacts']:
                keys.add(('email', (contact['email'] or '').casefold()))
                keys.add(('phone', v.phone_key(contact['phone'])))
            keys.update(('address', v.normalized(prop['address'])) for prop in result['properties'])
            for key in keys:
                if key[1]:
                    file_matches[key].append(number)
            rows.append({'row':number, 'title':result['title'], 'valid':True, 'possible_duplicates':matches})
        except v.SalesError as exc:
            rows.append({'row':number, 'title':values.get('title') or values.get('_caller_csv', {}).get('owner_name'), 'valid':False, 'error':str(exc)})
        finally:
            nested.rollback()
    related = defaultdict(set)
    for group in file_matches.values():
        if len(group) > 1:
            for number in group:
                related[number].update(group)
    for row in rows:
        row['matching_file_rows'] = sorted(related[row['row']] - {row['row']})
    return {'rows':rows,'valid':all(row['valid'] for row in rows),'count':len(rows),
            'fingerprint':v.fingerprint({'csv':data.get('csv'),'source_id':data.get('source_id')}),'warning':'Each row creates an opportunity. Duplicate suggestions require human review; no automatic merging.'}


def ingest(service, data):
    v.fields(data, {'source_id','external_id','original','lead'})
    source_id = v.integer(data.get('source_id'),'Source')
    service.source({'source_id':source_id})
    external_id = v.string(data.get('external_id'),'External source ID',240,True)
    v.fields(data.get('lead'), {'title','account','account_id','contacts','properties','source_reference','summary','assigned_user_id'})
    original = v.string(data.get('original'),'Original source text',50000,True)
    digest = v.fingerprint(data)
    service.lock_key(f'sales-intake:{source_id}:{external_id}')
    row = service.db.scalar(select(Intake).where(Intake.source_id == source_id,Intake.external_id == external_id))
    if row:
        if row.fingerprint != digest: raise v.SalesError('This source ID already contains different data; review the existing intake record.',409)
        return {'intake_id':row.id,'deal_id':row.deal_id,'status':row.status,'error':row.error,'replayed':True}
    row = Intake(source_id=source_id,external_id=external_id,original=data,fingerprint=digest)
    service.db.add(row)
    service.db.flush()
    nested = service.db.begin_nested()
    try:
        result = service.create({**data['lead'],'source_id':source_id})
        nested.commit()
        row.deal_id, row.status = result['id'], 'processed'
    except v.SalesError as exc:
        nested.rollback()
        row.status, row.error = 'failed', str(exc)
    service.db.flush()
    return {'intake_id':row.id,'deal_id':row.deal_id,'status':row.status,'error':row.error}


def retry(service, identity, data):
    service.require_manager()
    v.fields(data, {'lead'})
    row = service.row(Intake,identity,lock=True)
    if row.status != 'failed': raise v.SalesError('Only failed intake records can be retried.')
    v.fields(data.get('lead'), {'title','account','account_id','contacts','properties','source_reference','summary','assigned_user_id'})
    result = service.create({**data['lead'],'source_id':row.source_id})
    row.status,row.error,row.deal_id = 'processed',None,result['id']
    service.log(service.deal(result['id']),'intake_retry','Reviewed failed intake',{'intake_id':row.id,'correction':data['lead']})
    return result


def commit_csv(service, data):
    v.fields(data, {'csv','source_id','preview_fingerprint','duplicates_reviewed'})
    values = {k:data.get(k) for k in ('csv','source_id')}
    if data.get('preview_fingerprint') != v.fingerprint(values): raise v.SalesError('Preview this exact file and source before importing.')
    if data.get('duplicates_reviewed') is not True: raise v.SalesError('Review the possible duplicates before committing the import.')
    results = []
    source_id = v.integer(data.get('source_id'), 'Source', optional=True)
    for number, lead in parse_csv(data.get('csv')):
        external_id = f"csv:{data['preview_fingerprint']}:{number}"
        # The reviewed file fingerprint includes its fallback source. A retry
        # returns the same intake even if names in the team directory change.
        previous = service.db.scalar(select(Intake).where(Intake.external_id == external_id))
        if previous:
            if previous.status != 'processed': raise v.SalesError(f'Row {number} needs intake review.')
            results.append({'intake_id': previous.id, 'deal_id': previous.deal_id, 'status': previous.status, 'replayed': True})
            continue
        try:
            captured = create_row(service, lead, source_id)
        except v.SalesError as exc:
            raise v.SalesError(f'Row {number}: {exc}') from None
        intake = Intake(source_id=captured['source_id'], external_id=external_id,
                        original={'original': json.dumps(lead, ensure_ascii=False), 'lead': lead},
                        fingerprint=v.fingerprint(lead), deal_id=captured['id'], status='processed')
        service.db.add(intake); service.db.flush()
        results.append({'intake_id': intake.id, 'deal_id': captured['id'], 'status': 'processed'})
    return {'count':len(results),'records':results}


def export_csv(service, filters):
    if not service.can_export: raise v.SalesError('Sales export access is required.',403)
    statement = service.filtered(filters)
    caller = filters.get('layout') == 'caller'
    ordered = service.order_leads(statement, filters) if caller else statement.order_by(Deal.id)
    rows = service.db.scalars(ordered.limit(10001)).all()
    if len(rows)>10000: raise v.SalesError('Narrow the filters to export at most 10,000 opportunities.')
    output=io.StringIO(newline=''); writer=csv.writer(output)
    keys = ('owner_name','phone','email','property_address','salesperson','lead_status') if caller else (
        'code','title','account_name','stage_label','outcome','assigned_name','source_name',
        'property_count','annual_management_revenue','created_at')
    writer.writerow(keys)
    for values in service.summaries(rows):
        if caller:
            def contacts(key):
                return ' | '.join(dict.fromkeys(c[key] for c in values['contact_summary'] if c.get(key)))
            values = {'owner_name': values['owner_name'], 'phone': contacts('phone'),
                      'email': contacts('email'),
                      'property_address': ' | '.join(p['address'] for p in values['properties'] if p.get('address')),
                      'salesperson': values['assigned_name'], 'lead_status': values['lead_status_label']}
        # Neutralize spreadsheet formulas, including leading whitespace/control chars.
        writer.writerow([safe_cell(values.get(key)) for key in keys])
    service.log(None,'export',f'Exported {len(rows)} Sales opportunities',{'filters':dict(filters)})
    return output.getvalue()


def safe_cell(value):
    value='' if value is None else str(value)
    return "'"+value if value.lstrip().startswith(('=','+','-','@')) or value.startswith(('\t','\r','\n')) else value
