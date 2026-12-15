# Self-check for migration 11 against the live project: a lapsed tenant is locked out at the database, and
# account deletion removes rows, the uploaded file and the auth user. Creates and deletes its own throwaway account.
# Run from the repo root: python supabase/tests/entitlement_delete_check.py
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
    st, _ = call(f'{URL}/storage/v1/object/attachments/selftest-{time.time_ns()}.pdf', b'%PDF-1.4 selftest', jwt, ctype='application/pdf')
    assert st == 200, ('upload', st, _)
    job = {'job_name': 'selftest', 'contract_value': 1, 'estimated_cost': 1}
    st, _ = call(f'{URL}/rest/v1/job', job, jwt)
    assert st == 201, ('insert while entitled', st, _)
    st, rows = call(f'{URL}/rest/v1/job?select=id', bearer=jwt)
    assert st == 200 and len(rows) == 1, ('read while entitled', st, rows)

    sql(f"update public.customer set trial_ends_at = now() - interval '1 day' where email = '{email}'")
    st, rows = call(f'{URL}/rest/v1/job?select=id', bearer=jwt)
    assert rows == [], ('lapsed tenant can still read', st, rows)
    st, _ = call(f'{URL}/rest/v1/job', job, jwt)
    assert st in (401, 403), ('lapsed tenant can still write', st, _)
    st, ses = fn('getCustomerSession', {'session_token': tok})
    assert ses['supabase_session'] is None, 'lapsed tenant still gets a data session'
    sql(f"update public.customer set trial_ends_at = now() + interval '1 day' where email = '{email}'")
finally:
    st, d = fn('deleteCustomerAccount', {'session_token': tok, 'password': pw})
assert st == 200 and d.get('success'), ('delete', st, d)
left = sql(f"""select (select count(*) from public.customer where email = '{email}') as customer,
  (select count(*) from auth.users where email = '{email}') as auth_user,
  (select count(*) from public.job where job_name = 'selftest') as jobs,
  (select count(*) from storage.objects where name like 'selftest-%') as files""")[0]
assert not any(left.values()), ('left behind', left)
print('OK: lapsed tenant locked out; deletion removed', left)
