# Self-check for the deployed checkProfitLeakage: a job with nothing logged stores no margin and no alerts;
# one logged cost produces the right margin and alert. Creates and deletes its own throwaway account.
# Run from the repo root: python supabase/tests/profit_leakage_check.py
import json, re, time, urllib.request, urllib.error

env = lambda p: dict(l.strip().split('=', 1) for l in open(p, encoding='utf-8') if '=' in l)
TOKEN = env('.env')['SUPABASE_ACCESS_TOKEN'].strip()
pub = env('.env.local')
URL, ANON = pub['VITE_SUPABASE_URL'].strip(), pub['VITE_SUPABASE_PUBLISHABLE_KEY'].strip()
REF = re.findall(r'//([a-z0-9]+)\.', URL)[0]


def call(url, body=None, bearer=ANON, method=None, ctype='application/json', extra=None):
    data = body if isinstance(body, bytes) else (json.dumps(body).encode() if body is not None else None)
    h = {'Authorization': 'Bearer ' + bearer, 'apikey': ANON, 'Content-Type': ctype, 'User-Agent': 'curl/8', **(extra or {})}
    try:
        r = urllib.request.urlopen(urllib.request.Request(url, data, h, method=method))
        raw = r.read()
        return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


fn = lambda name, body: call(f'{URL}/functions/v1/{name}', body)
sql = lambda q: call(f'https://api.supabase.com/v1/projects/{REF}/database/query', {'query': q}, bearer=TOKEN)[1]

email, pw = f'cps-selftest-{int(time.time())}@example.com', 'Selftest-' + str(time.time_ns())
st, reg = fn('registerCustomer', {'email': email, 'password': pw, 'full_name': 'Self Test'})
assert st == 200, (st, reg)
tok = reg['session_token']
try:
    st, ses = fn('getCustomerSession', {'session_token': tok})
    jwt = ses['supabase_session']['access_token']
    rep = {'Prefer': 'return=representation'}
    st, rows = call(f'{URL}/rest/v1/job', {'job_name': 'selftest', 'contract_value': 1000, 'estimated_cost': 600}, jwt, extra=rep)
    assert st == 201, ('insert job', st, rows)
    jid = rows[0]['id']
    check = lambda: call(f'{URL}/functions/v1/checkProfitLeakage', {'job_id': jid}, jwt)
    stored = lambda: call(f'{URL}/rest/v1/job?select=true_margin_percent,profit_alerts&id=eq.{jid}', bearer=jwt)[1][0]

    st, r = check()
    assert st == 200 and r['success'], ('no costs', st, r)
    assert r['alerts'] == [] and stored() == {'true_margin_percent': None, 'profit_alerts': None}, ('no costs', r['alerts'], stored())

    st, _ = call(f'{URL}/rest/v1/job_expense', {'job_id': jid, 'category': 'materials', 'amount': 900}, jwt)
    assert st == 201, ('insert expense', st, _)
    st, r = check()
    assert st == 200 and round(r['projected_margin'], 2) == 10, ('with costs', st, r)
    s = stored()
    assert float(s['true_margin_percent']) == 10 and 'Low margin job' in s['profit_alerts'], ('with costs', s)
finally:
    st, d = fn('deleteCustomerAccount', {'session_token': tok, 'password': pw})
assert st == 200 and d.get('success'), ('delete', st, d)
left = sql(f"select count(*) as n from auth.users where email = '{email}'")[0]
assert left['n'] == 0, ('left behind', left)
print('OK: no margin stored until costs are logged; $900 on a $1,000 job stores 10% and raises Low margin job')
