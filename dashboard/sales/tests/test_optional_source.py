"""Acceptance coverage for an optional, format-validated source evidence URL."""
import pytest

from .test_api import app, client, post


@pytest.mark.parametrize('source', [{}, {'source_reference': ''}, {'source_reference': None}])
def test_blank_source_can_be_created_reopened_and_saved(app, factory, source):
    c = client(app, 'sales')
    response = post(c, 'leads', {'title': 'Optional source QA', **source})
    assert response.status_code == 200, response.json
    identity = response.json['id']
    reopened = client(app, 'sales').get(f'/sales/api/leads/{identity}').json
    assert reopened['source_reference'] is None
    saved = post(c, f'leads/{identity}', {
        'version': reopened['version'], 'summary': 'Saved without inventing an evidence link',
    }, method='PATCH')
    assert saved.status_code == 200
    persisted = client(app, 'sales').get(f'/sales/api/leads/{identity}').json
    assert persisted['source_reference'] is None
    assert persisted['summary'] == 'Saved without inventing an evidence link'


@pytest.mark.parametrize('value', ['n/a', 'not a link', 'http://example.invalid/evidence', 'javascript:alert(1)'])
def test_nonempty_invalid_source_is_rejected_without_creating_a_record(app, factory, value):
    c = client(app, 'sales')
    response = post(c, 'leads', {'title': 'Rejected source QA', 'source_reference': value})
    assert response.status_code == 400
    assert 'HTTPS link' in response.json['error']
    assert c.get('/sales/api/leads').json['total'] == 0


def test_valid_source_survives_other_edits_and_title_remains_required(app, factory):
    c = client(app, 'sales')
    url = 'https://example.invalid/evidence/868?reference=qa'
    invalid = post(c, 'leads', {'title': '', 'source_reference': ''})
    assert invalid.status_code == 400 and 'title is required' in invalid.json['error']
    created = post(c, 'leads', {'title': 'Valid source QA', 'source_reference': url})
    assert created.status_code == 200
    identity = created.json['id']
    reopened = client(app, 'sales').get(f'/sales/api/leads/{identity}').json
    assert reopened['source_reference'] == url
    saved = post(c, f'leads/{identity}', {'version': reopened['version'], 'summary': 'Keep original evidence'}, method='PATCH')
    assert saved.status_code == 200
    assert client(app, 'sales').get(f'/sales/api/leads/{identity}').json['source_reference'] == url
