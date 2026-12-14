"""Minimal human caller workflow; legacy commercial records remain intact."""
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo
from sqlalchemy import case, func, select
from . import validation as v
from .models import Activity, Agreement, Contact, Deal, DealContact, Task

CAPTURE_FIELDS = {'owner_name', 'phone', 'email', 'address', 'bedrooms', 'bathrooms',
                  'amenities', 'assigned_user_id', 'source_id', 'source_name',
                  'source_reference', 'internal_notes', 'lead_status', 'is_test'}


def status_expression():
    # Reading an older record never rewrites its original stage or disposition.
    return case((Deal.outcome == 'won', 'won'),
                (Deal.lead_status.is_not(None), Deal.lead_status),
                (Deal.outcome.in_(('lost', 'disqualified')), 'closed_lost'),
                (Deal.stage >= 3, 'qualified'),
                (Deal.stage >= 2, 'contacted'), else_='new')


def caller_status(deal):
    if deal.outcome == 'won': return 'won'
    if deal.lead_status: return deal.lead_status
    if deal.outcome in ('lost', 'disqualified'): return 'closed_lost'
    if deal.stage >= 3: return 'qualified'
    if deal.stage >= 2: return 'contacted'
    return 'new'


class CallerMixin:
    def caller_task_action(self, identity, data):
        deal = self.edit(identity, data)
        if deal.lead_status is None and deal.outcome != 'won':
            deal.lead_status = caller_status(deal)
            self.log(deal, 'caller_workflow', 'Task managed through the simplified caller workflow')
        return self.task_action(identity, data)

    def capture_lead(self, data):
        v.fields(data, CAPTURE_FIELDS)
        name = v.string(data.get('owner_name'), "Owner's name", 240, True)
        status = v.choice(data.get('lead_status') or 'new', v.LEAD_STATUSES, 'lead status')
        notes = v.string(data.get('internal_notes'), 'Internal notes')
        props = {k: data.get(k) for k in ('address', 'bedrooms', 'bathrooms', 'amenities') if k in data}
        has_property = any(value not in (None, '', []) for value in props.values())
        result = self.create({
            'title': name, 'account': {'name': name},
            'contacts': [{'name': name, 'phone': data.get('phone'), 'email': data.get('email')}],
            'properties': [props] if has_property else [],
            'assigned_user_id': data.get('assigned_user_id'),
            'source_id': data.get('source_id'), 'source_name': data.get('source_name') or 'Manual entry',
            'source_reference': data.get('source_reference'), 'is_test': data.get('is_test', False),
        })
        deal = self.deal(result['id'])
        deal.lead_status = status
        if status == 'closed_lost':
            deal.outcome, deal.closed_at = 'lost', self.now
            self.history(deal)
        if status != 'new':
            self.log(deal, 'lead_status', changes={'lead_status': {'before': None, 'after': status}})
        if notes:
            self.log(deal, 'note', notes, direction='internal')
        self.db.flush()
        return self.detail(deal.id)

    def update_lead_status(self, identity, data):
        v.fields(data, {'version', 'lead_status'})
        deal = self.edit(identity, data)
        status = v.choice(data.get('lead_status'), v.LEAD_STATUSES, 'lead status')
        if deal.outcome == 'won' or self.db.scalar(select(Agreement.id).where(Agreement.deal_id == deal.id)):
            raise v.SalesError('This lead has a signed agreement. Its signed outcome is retained.')
        before = caller_status(deal)
        if deal.lead_status == status: return self.detail(identity)
        changes = {'lead_status': {'before': before, 'after': status},
                   'previous_stage': deal.stage, 'previous_outcome': deal.outcome,
                   'previous_reason': deal.outcome_reason, 'previous_revisit_at': deal.revisit_at}
        deal.lead_status = status
        # Keep the old commercial stage and qualification evidence. The caller
        # status controls open/closed behavior without inventing an agreement.
        deal.outcome = 'lost' if status == 'closed_lost' else 'open'
        deal.closed_at = self.now if status == 'closed_lost' else None
        deal.revisit_at = None
        if status == 'closed_lost':
            cancelled = []
            for task in self.db.scalars(select(Task).where(Task.deal_id == deal.id, Task.status == 'open').with_for_update()):
                task.status, task.completed_at = 'cancelled', self.now
                task.outcome = 'Lead marked Closed/Lost'
                task.version += 1
                task.updated_at = self.now
                cancelled.append(task.id)
            changes['cancelled_task_ids'] = cancelled
        self.changed(deal)
        self.log(deal, 'lead_status', changes=changes)
        self.history(deal)
        self.notice(deal, 'stage_changed')
        self.db.flush()
        return self.detail(identity)

    def edit_owner(self, identity, data):
        v.fields(data, {'version', 'owner_name', 'assigned_user_id', 'contact_id', 'contact_version',
                        'phone', 'email'})
        self.lock_key('sales-relationships')
        deal = self.edit(identity, data)
        name = v.string(data.get('owner_name'), "Owner's name", 240, True)
        assigned = self.user(data.get('assigned_user_id'))
        # A specific contact/version is mandatory when editing an existing link;
        # never guess which of several contacts should be overwritten.
        if data.get('contact_id'):
            contact = self.row(Contact, data['contact_id'], lock=True)
            if not self.db.get(DealContact, (deal.id, contact.id)):
                raise v.SalesError('Choose a contact on this lead.')
            self.edit_record('contact', contact.id, {'version': data.get('contact_version'),
                             'name': name, 'email': data.get('email'), 'phone': data.get('phone')})
        else:
            if self.db.scalar(select(DealContact.contact_id).where(DealContact.deal_id == deal.id).limit(1)):
                raise v.SalesError('Reload and choose the owner contact before editing.', 409)
            self.attach_contact(deal, {'name': name, 'email': data.get('email'), 'phone': data.get('phone')})
        changes = {'title': {'before': deal.title, 'after': name},
                   'assigned_user_id': {'before': deal.assigned_user_id, 'after': assigned}}
        deal.title, deal.assigned_user_id = name, assigned
        self.changed(deal)
        self.log(deal, 'updated', changes=changes)
        if changes['assigned_user_id']['before'] != assigned:
            self.notice(deal, 'assigned', payload={'assigned_user_id': assigned})
        self.db.flush()
        return self.detail(identity)

    def calendar(self, filters):
        start = v.day(filters.get('start'), 'Calendar start', True)
        end = v.day(filters.get('end'), 'Calendar end', True)
        if not 0 < (end - start).days <= 42:
            raise v.SalesError('Choose a calendar range of 1 to 42 days.')
        try: page = int(filters.get('page', 1))
        except (ValueError, TypeError): raise v.SalesError('Invalid calendar page.') from None
        v.integer(page, 'Calendar page', 1, 100000)
        zone = ZoneInfo(self.settings().timezone)
        # Calendar filters concern task owners/due dates, not lead capture dates.
        ids = self.filtered({'record_scope': filters.get('record_scope', 'genuine')}).with_only_columns(Deal.id)
        statement = select(Task, Deal.title).join(Deal, Deal.id == Task.deal_id).where(
            Task.deal_id.in_(ids), Task.status == 'open',
            Task.due_at >= datetime.combine(start, time.min, zone),
            Task.due_at < datetime.combine(end, time.min, zone))
        if filters.get('assigned_user_id'):
            try: assigned = int(filters['assigned_user_id'])
            except (ValueError, TypeError): raise v.SalesError('Invalid salesperson.') from None
            statement = statement.where(Task.assigned_user_id == assigned)
        total = self.db.scalar(select(func.count()).select_from(statement.subquery()))
        rows = self.db.execute(statement.order_by(Task.due_at, Task.id).limit(200).offset((page - 1) * 200))
        return {'tasks': [{**self.task_dict(t), 'deal_title': title} for t, title in rows],
                'total': total, 'page': page, 'page_size': 200, 'timezone': self.settings().timezone}

    def caller_report(self, filters):
        ids = self.filtered({**filters, 'record_scope': 'genuine'}).with_only_columns(Deal.id)
        counts = dict(self.db.execute(select(status_expression(), func.count()).where(Deal.id.in_(ids))
                                     .group_by(status_expression())).all())
        # Activity dates are independent of the creation cohort: an older lead's
        # conversation this month must appear in this month's sales activity.
        activity_filters = {k: value for k, value in filters.items() if k not in ('created_from', 'created_to')}
        activity_ids = self.filtered({**activity_filters, 'record_scope': 'genuine'}).with_only_columns(Deal.id)
        activities = select(Activity.kind, func.count()).where(Activity.deal_id.in_(activity_ids),
                            Activity.kind.in_(('note', 'call', 'email', 'meeting', 'sms', 'whatsapp')))
        zone = ZoneInfo(self.settings().timezone)
        for key, end in (('created_from', False), ('created_to', True)):
            if filters.get(key):
                value = v.day(filters[key], key, True) + (timedelta(days=1) if end else timedelta())
                boundary = datetime.combine(value, time.min, zone).astimezone(timezone.utc)
                activities = activities.where(Activity.occurred_at < boundary if end else Activity.occurred_at >= boundary)
        return {'opportunities': sum(counts.values()), 'statuses': counts,
                'activity_counts': dict(self.db.execute(activities.group_by(Activity.kind)).all()),
                'timezone': self.settings().timezone}
