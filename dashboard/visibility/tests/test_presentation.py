import copy
import json
from sqlalchemy import event,select
import pytest
from dashboard.visibility.models import Report
from dashboard.visibility.presentation import compact, projection, history, actual_status, reviewed_history
from dashboard.visibility.service import validate,save,ReportError
from dashboard.visibility.tests.test_reports import fixture_report, sessions, app


def chart_fixture():
    r=fixture_report()
    r['visuals']={'key_gaps':['Search access is blocked.'],'seo':[dict(engine='google',metric='clicks',value=0,start='2026-10-20',end='2026-10-26',segment='Domain Web',comparable_key='scope-7d',source='https://search.google.com/search-console',note='Verified complete period.')],'geo':[]}
    return r


def test_optional_contract_remains_backward_compatible():
    validate(fixture_report())
    r=chart_fixture();validate(r)
    assert compact(r)['seo'][0]['value']==0
    r['visuals']['seo'][0]['value']=None
    validate(r)
    assert compact(r)['seo'][0]['value'] is None


@pytest.mark.parametrize('mutation',[
    lambda r:r.update(visuals=None),
    lambda r:r['visuals']['seo'][0].update(start='2026-10-21'),
    lambda r:r['visuals']['seo'][0].update(value=-1),
    lambda r:r['visuals']['seo'][0].update(value=True),
    lambda r:r['visuals']['seo'][0].update(metric='ctr',value=101),
    lambda r:r['visuals']['seo'][0].update(engine='bing_ai'),
    lambda r:r['visuals']['seo'][0].update(source='javascript:alert(1)'),
    lambda r:r['visuals'].update(key_gaps=['x'*181]),
    lambda r:r['visuals']['seo'].append(copy.deepcopy(r['visuals']['seo'][0])),
])
def test_reject_misleading_visuals(mutation):
    r=chart_fixture();mutation(r)
    with pytest.raises(ReportError):validate(r)


def owner_and_muse():
    r=fixture_report()
    # Exclusions are historical storage conventions, not zero completed tests.
    muse=r['samples'][3]
    muse.update(status='excluded',answer='First answer',mode='Personalized side chat')
    p=r['providers'][3];p.update(blocked=0,excluded=1)
    owner=dict(r['samples'][0],prompt_id='owner-pnw-shortlist',status='excluded',answer='Full owner answer',notes='Owner cohort; actual result: completed; excluded from traveler scoring only.')
    r['samples'].append(owner);r['providers'][0].update(planned=2,excluded=1)
    return r


def test_owner_personalized_and_clean_denominators_stay_separate():
    r=owner_and_muse();validate(r);view=compact(r)
    rows={(g['provider'],g['audience']):g for g in view['geo']}
    assert rows['chatgpt','traveler']['planned']==1
    assert rows['chatgpt','traveler']['completed']==0
    assert rows['chatgpt','owner']['completed']==1
    assert rows['muse','traveler']['completed']==1
    assert rows['muse','traveler']['personalized'] is True
    assert rows['muse','traveler']['recommendations']=={'n':None,'d':0}
    assert actual_status(dict(r['samples'][-1],answer='Partial text',notes='Owner cohort; actual result: error; excluded from traveler scoring only.'))=='error'


def test_visual_rates_cannot_change_clean_scores_or_invent_coverage():
    r=chart_fixture();g=compact(r)['geo'][0];r['visuals']['geo']=[g]
    validate(r)
    g['recommendations']={'n':0,'d':1}
    with pytest.raises(ReportError):validate(r)
    g['recommendations']={'n':None,'d':0};g['completed']=1
    with pytest.raises(ReportError):validate(r)


def test_personalized_rates_cannot_become_clean_or_use_incomplete_citations():
    r=owner_and_muse();g=next(g for g in compact(r)['geo'] if g['provider']=='muse');r['visuals']={'key_gaps':[],'seo':[],'geo':[g]}
    g.update(recommendations={'n':1,'d':1});validate(r)
    g['personalized']=False
    with pytest.raises(ReportError):validate(r)
    g['personalized']=True;g['comparable_key']='pretend-clean'
    with pytest.raises(ReportError):validate(r)
    g['comparable_key']=None;g['citation_basis']='complete_only';g['citations']={'n':1,'d':1}
    with pytest.raises(ReportError,match='complete source'):validate(r)


def test_history_uses_latest_revision_site_scope_and_no_answer_payload(sessions):
    with sessions() as db:
        r=chart_fixture();save(db,r,'one',0,'qa');db.commit()
        r['visuals']['seo'][0]['value']=2;save(db,r,'two',1,'qa');db.commit()
        statements=[]
        event.listen(db.bind,'before_cursor_execute',lambda conn,cursor,statement,*args:statements.append(statement))
        rows=history(db)
        assert len(rows)==1 and rows[0]['revision']==2 and rows[0]['seo'][0]['value']==2
        assert all('payload' not in s.lower() for s in statements)
        row=db.scalar(select(Report).where(Report.revision==2));row.site='other.example';db.commit()
        assert history(db)[0]['revision']==1


def test_reviewed_backfill_requires_exact_fingerprint():
    known=reviewed_history()['11'];r=fixture_report();r.update(id=11,revision=1)
    assert projection(r,'wrong')['seo']==[]
    r.pop('samples')
    assert projection(r,known['fingerprint'])['seo']==known['seo']
    r['revision']=2
    assert projection(r,known['fingerprint'])['seo']==[]


def test_summary_chart_json_is_safe_and_no_answers_loaded(app,sessions):
    r=chart_fixture();r['visuals']['key_gaps']=['</script><img src=x onerror=alert(1)>']
    with sessions() as db:save(db,r,'safe',0,'qa');db.commit()
    html=app.test_client().get('/visibility/').data.decode()
    assert '</script><img' not in html
    assert '\\u003c/script\\u003e' in html
    assert 'First answer' not in html
    detail=app.test_client().get('/visibility/reports/1').data.decode()
    assert 'Research notes, metrics &amp; methodology' in detail
    assert 'data-result="blocked"' in detail
