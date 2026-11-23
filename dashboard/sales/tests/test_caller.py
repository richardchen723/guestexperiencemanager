"""Acceptance checks for the November 4 caller workflow and import contract."""
import csv
import io
from datetime import timedelta
from uuid import uuid4
import pytest
from sqlalchemy import select, func
from dashboard.sales import imports, validation as v
from dashboard.sales.models import Activity, Deal, Task, migrate
from .conftest import run, lead, sent, sign, NOW
from .test_api import app, client, post


def test_caller_export_matches_list_columns_and_current_status(service):
    service.capture_lead({'owner_name': '=Example owner', 'phone': '+12025550123',
                         'email': 'owner@example.invalid', 'address': '10 Example Road',
                         'lead_status': 'qualified'})
    service.capture_lead({'owner_name': 'Outside status filter'})
    rows = list(csv.DictReader(io.StringIO(imports.export_csv(service, {'layout': 'caller', 'lead_status': 'qualified'}))))
    assert len(rows) == 1
    assert list(rows[0]) == ['owner_name','phone','email','property_address','salesperson','lead_status']
    assert rows[0]['owner_name'] == "'=Example owner"
    assert rows[0]['phone'] == "'+12025550123"
    assert rows[0]['email'] == 'owner@example.invalid'
    assert rows[0]['property_address'] == '10 Example Road'
    assert rows[0]['lead_status'] == 'Qualified'
    assert 'stage_label' in next(csv.reader(io.StringIO(imports.export_csv(service, {}))))


def test_name_only_capture_notes_and_status_reopen(app, factory):
    c = client(app, 'sales')
    created = post(c, 'leads', {'owner_name': 'Jamie', 'source_reference': ''})
    assert created.status_code == 200, created.json
    d = created.json
    assert d['title'] == d['owner_name'] == d['contacts'][0]['name'] == 'Jamie'
    assert d['assigned_user_id'] is None and d['properties'] == [] and d['source_reference'] is None
    for message in ['First conversation', 'Second follow-up']:
        saved = post(c, f"leads/{d['id']}/activities", {'version': d['version'], 'kind': 'note', 'body': message})
        assert saved.status_code == 200, saved.json
        d = saved.json
    for status in ['contacted', 'qualified', 'closed_lost', 'new']:
        saved = post(c, f"leads/{d['id']}/status", {'version': d['version'], 'lead_status': status})
        assert saved.status_code == 200, saved.json
        d = saved.json
        reopened = client(app, 'sales').get(f"/sales/api/leads/{d['id']}").json
        assert reopened['lead_status'] == status and reopened['primary_task'] is None
    notes = c.get(f"/sales/api/leads/{d['id']}/notes").json['notes']
    assert [n['body'] for n in notes] == ['Second follow-up', 'First conversation']
    assert all(n['occurred_at'] and n['actor_name'] == 'Sales' for n in notes)
    rows = c.get('/sales/api/leads').json['deals']
    assert rows[0]['contact_summary'][0]['name'] == 'Jamie'


def test_owner_edit_and_source_preservation(app, factory):
    c = client(app)
    d = post(c, 'leads', {'owner_name': 'Jamie', 'address': '100 Example Lane',
                         'source_reference': 'https://example.invalid/source'}).json
    contact = d['contacts'][0]
    r = post(c, f"leads/{d['id']}/owner", {'version': d['version'], 'owner_name': 'Jamie Lee',
             'phone': '+12025550101', 'email': 'jamie@example.invalid', 'assigned_user_id': None,
             'contact_id': contact['id'], 'contact_version': contact['version']})
    assert r.status_code == 200, r.json
    reopened = c.get(f"/sales/api/leads/{d['id']}").json
    assert reopened['owner_name'] == reopened['title'] == 'Jamie Lee'
    assert reopened['contacts'][0]['email'] == 'jamie@example.invalid'
    assert reopened['source_reference'] == 'https://example.invalid/source'
    assert reopened['properties'][0]['address'] == '100 Example Lane'
    assert reopened['properties'][0]['name'] == ''
    stale = post(c, f"leads/{d['id']}/status", {'version': d['version'], 'lead_status': 'qualified'})
    assert stale.status_code == 409


@pytest.mark.parametrize('source', ['Manual Entry', 'Facebook', 'Instagram', 'Contact Form', 'Email', 'Other'])
def test_caller_lead_source_persists_on_reopen(app, factory, source):
    c = client(app, 'sales')
    original = post(c, 'leads', {'owner_name': 'Existing owner'}).json
    assert original['source_name'] == 'Manual entry'

    created = post(c, 'leads', {'owner_name': 'New owner', 'source_name': source})
    assert created.status_code == 200, created.json
    reopened = client(app, 'sales').get(f"/sales/api/leads/{created.json['id']}").json
    assert reopened['source_id'] == created.json['source_id']
    assert reopened['source_name'].casefold() == source.casefold()
    if source == 'Manual Entry':
        assert reopened['source_id'] == original['source_id']

    existing = c.get(f"/sales/api/leads/{original['id']}").json
    assert existing['source_id'] == original['source_id']
    assert existing['source_name'] == original['source_name']


@pytest.mark.parametrize('values', [
    {'owner_name': ''}, {'owner_name': 'Jamie', 'email': 'not-email'},
    {'owner_name': 'Jamie', 'source_reference': 'N/A'},
    {'owner_name': 'Jamie', 'lead_status': 'won'},
    {'owner_name': 'Jamie', 'bathrooms': '2.25'},
])
def test_invalid_supplied_values_do_not_create_leads(app, factory, values):
    c = client(app)
    assert post(c, 'leads', values).status_code == 400
    assert c.get('/sales/api/leads').json['total'] == 0


def test_close_cancels_scheduled_work_and_reopen_preserves_history(service):
    d = run(service, 'capture_lead', owner_name='Owner', internal_notes='Original note')
    d = run(service, 'task_action', d['id'], version=d['version'], action='create',
            title='Scheduled call', kind='call', assigned_user_id=2, due_at='2026-10-29T17:00:00Z')
    d = run(service, 'update_lead_status', d['id'], version=d['version'], lead_status='closed_lost')
    assert d['tasks'][0]['status'] == 'cancelled'
    d = run(service, 'update_lead_status', d['id'], version=d['version'], lead_status='contacted')
    assert d['tasks'][0]['status'] == 'cancelled' and d['outcome'] == 'open'
    assert any(a['body'] == 'Original note' for a in d['activities'])


def test_existing_data_and_signed_scope_are_retained(service):
    d = lead(service, summary='Earlier context')
    original = service.deal(d['id'])
    assert original.lead_status is None and d['lead_status'] == 'new'
    d = run(service, 'update_lead_status', d['id'], version=d['version'], lead_status='qualified')
    assert d['summary'] == 'Earlier context' and len(d['properties']) == 2
    signed = sign(service, sent(service))
    with pytest.raises(v.SalesError, match='signed agreement'):
        run(service, 'update_lead_status', signed['id'], version=signed['version'], lead_status='closed_lost')
    assert service.detail(signed['id'])['lead_status'] == 'won'


def test_csv_all_fields_preview_rollback_commit_and_replay(service):
    output = io.StringIO(); writer = csv.writer(output); writer.writerow(imports.COLUMNS)
    writer.writerow(['Jamie', '+12025550101', 'jamie@example.invalid', '123 Lake Road, Example',
                     '0', '2.5', 'Waterfront|Hot tub', 'Operations', 'Qualified', 'Research batch',
                     'https://example.invalid/research', 'Research note\nSecond line'])
    writer.writerow(['Pat'] + [''] * (len(imports.COLUMNS)-1))
    data = {'csv': output.getvalue(), 'source_id': None}
    preview = imports.preview(service, data)
    assert preview['valid'], preview
    assert service.db.scalar(select(func.count()).select_from(Deal)) == 0
    saved = imports.commit_csv(service, {**data, 'preview_fingerprint': preview['fingerprint'], 'duplicates_reviewed': True})
    d = service.detail(saved['records'][0]['deal_id'])
    assert d['owner_name'] == 'Jamie' and d['assigned_user_id'] == 2 and d['lead_status'] == 'qualified'
    assert d['source_name'] == 'Research batch' and d['source_reference'] == 'https://example.invalid/research'
    assert d['properties'][0]['bedrooms'] == 0 and d['properties'][0]['bathrooms'] == '2.5'
    assert d['properties'][0]['amenities'] == ['Waterfront', 'Hot tub']
    assert d['contacts'][0]['phone'] == '+12025550101'
    assert any(a['body'] == 'Research note\nSecond line' for a in d['activities'])
    partial = service.detail(saved['records'][1]['deal_id'])
    assert partial['source_reference'] is None and partial['assigned_user_id'] is None and partial['lead_status'] == 'new'
    again = imports.commit_csv(service, {**data, 'preview_fingerprint': preview['fingerprint'], 'duplicates_reviewed': True})
    assert [r['deal_id'] for r in again['records']] == [r['deal_id'] for r in saved['records']]
    assert service.db.scalar(select(func.count()).select_from(Deal)) == 2


def test_csv_bad_rows_and_unknown_headers(service):
    with pytest.raises(v.SalesError, match='supported columns'):
        imports.parse_csv('owner_name,unexpected\nOwner,x\n')
    for header, value in [('salesperson', 'Unknown person'), ('lead_status', 'Won'), ('source_evidence_url', 'n/a'), ('bedrooms', '2.5')]:
        r = imports.preview(service, {'csv': f'owner_name,{header}\nOwner,{value}\n', 'source_id': None})
        assert not r['valid'] and r['rows'][0]['error']
    service.users[3] = {'id': 3, 'name': 'Operations'}
    r = imports.preview(service, {'csv': 'owner_name,salesperson\nOwner,Operations\n', 'source_id': None})
    assert not r['valid']


def test_calendar_task_assignment_timezone_and_reports(service):
    d = run(service, 'capture_lead', owner_name='Old lead', assigned_user_id=1)
    service.deal(d['id']).created_at = NOW-timedelta(days=100)
    d = run(service, 'task_action', d['id'], version=d['version'], action='create', title='Team call', kind='call', assigned_user_id=2, due_at='2026-10-29T01:00:00Z')
    run(service, 'add_activity', d['id'], version=d['version'], kind='note', body='Current conversation')
    calendar = service.calendar({'start': '2026-10-28', 'end': '2026-10-29', 'assigned_user_id': '2', 'created_from': '2026-10-28'})
    assert calendar['total'] == 1 and calendar['tasks'][0]['assigned_name'] == 'Operations'
    assert service.calendar({'start': '2026-10-28', 'end': '2026-10-29', 'assigned_user_id': '1'})['total'] == 0
    report = service.caller_report({'created_from': '2026-10-28', 'created_to': '2026-10-28'})
    assert report['opportunities'] == 0 and report['activity_counts']['note'] == 1
    with pytest.raises(v.SalesError): service.calendar({'start': '2026-01-01', 'end': '2026-12-31'})


def test_standard_csv_api_template_and_commit_proof(app, factory):
    c = client(app, 'sales')
    assert c.get('/sales/api/import/template.csv').text.strip() == ','.join(imports.COLUMNS)
    assert c.get('/sales/import-guide').status_code == 200
    data = {'csv': 'owner_name\nName only\n', 'source_id': None}
    p = c.post('/sales/api/import/preview', json=data, headers={'X-CSRF-Token': 'qa-csrf'})
    assert p.status_code == 200 and p.json['valid'], p.json
    result = post(c, 'import/commit', {**data, 'preview_fingerprint': p.json['fingerprint'],
                  'preview_token': p.json['preview_token'], 'duplicates_reviewed': True})
    assert result.status_code == 200 and result.json['count'] == 1, result.json
    assert c.get('/sales/api/leads?lead_status=new').json['total'] == 1
    assert c.get('/sales/api/leads?lead_status=qualified').json['total'] == 0
    assert c.get('/sales/api/caller-report').json['opportunities'] == 1


def test_migration_keeps_existing_values(engine, service):
    d = lead(service, summary='Retained data')
    service.db.commit()
    with engine.begin() as conn: migrate(conn)
    assert service.detail(d['id'])['summary'] == 'Retained data'
    assert service.deal(d['id']).lead_status is None


def test_legacy_primary_task_can_finish_without_forced_replacement(service):
    d = lead(service)
    d = run(service, 'transition', d['id'], version=d['version'], stage=1)
    task_id = d['primary_task']['id']
    d = run(service, 'caller_task_action', d['id'], version=d['version'], task_id=task_id,
            action='complete', outcome='Finished conversation')
    assert d['primary_task'] is None and d['tasks'][0]['status'] == 'completed'
    assert d['caller_workflow'] and d['stage'] == 1
    with pytest.raises(v.SalesError, match='Update status'):
        run(service, 'transition', d['id'], version=d['version'], stage=0, reason='Old browser')


def test_csv_source_can_be_omitted_from_api(app, factory):
    c = client(app)
    data = {'csv': 'owner_name\nNo source required\n'}
    p = c.post('/sales/api/import/preview', json=data, headers={'X-CSRF-Token': 'qa-csrf'}).json
    result = post(c, 'import/commit', {**data, 'preview_fingerprint': p['fingerprint'],
                  'preview_token': p['preview_token'], 'duplicates_reviewed': True})
    assert result.status_code == 200, result.json


def test_preview_flags_matches_within_file_before_any_leads_exist(service):
    content = ('owner_name,email,phone,property_address\n'
               'Owner A,a@example.invalid,+1 202 555 0149,12 Example Lane\n'
               'Owner B,A@example.invalid,,\n'
               'Owner C,,12025550149,\n'
               'Owner D,,,12 example lane\n'
               'Independent owner,,,\n')
    before = service.db.scalar(select(func.count()).select_from(Deal))
    result = imports.preview(service, {'csv': content})
    assert result['valid']
    assert [row['matching_file_rows'] for row in result['rows']] == [[3, 4, 5], [2], [2], [2], []]
    assert service.db.scalar(select(func.count()).select_from(Deal)) == before


def test_owner_sort_and_export_follow_displayed_contact_across_pages(service):
    service.create({'title': 'A legacy title', 'account': {'name': 'Historical account'},
                    'contacts': [{'name': 'zoe'}]})
    service.capture_lead({'owner_name': 'Alex'})
    service.capture_lead({'owner_name': 'Bea'})
    filters = {'sort': 'owner', 'page_size': 1}
    names = [service.listing({**filters, 'page': page})['deals'][0]['owner_name'] for page in (1, 2, 3)]
    assert names == ['Alex', 'Bea', 'zoe']
    exported = csv.DictReader(io.StringIO(imports.export_csv(service, {**filters, 'layout': 'caller'})))
    assert [row['owner_name'] for row in exported] == names
