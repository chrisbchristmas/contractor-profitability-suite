# Self-check for the paid path against the live project: a signed checkout event activates a lapsed tenant and lifts
# the paywall, bad signatures and replays are rejected, and Stripe itself delivers subscription events to the endpoint
# (a $0 one-day trial subscription on a throwaway Stripe customer, cancelled and deleted here; nothing is charged).
# Creates and deletes its own throwaway account. Run from the repo root: python supabase/tests/webhook_check.py
import hashlib, hmac, json, re, time, urllib.parse, urllib.request, urllib.error

env = lambda p: dict(l.strip().split('=', 1) for l in open(p, encoding='utf-8') if '=' in l and not l.startswith('#'))
root, sec, pub = env('.env'), env('supabase/.env'), env('.env.local')
TOKEN, WHSEC, SK = root['SUPABASE_ACCESS_TOKEN'].strip(), sec['STRIPE_WEBHOOK_SECRET'].strip(), sec['STRIPE_SECRET_KEY'].strip()
URL, ANON = pub['VITE_SUPABASE_URL'].strip(), pub['VITE_SUPABASE_PUBLISHABLE_KEY'].strip()
REF = re.findall(r'//([a-z0-9]+)\.', URL)[0]


def call(url, body=None, bearer=ANON, method=None, extra=None):
    data = body if isinstance(body, bytes) else (json.dumps(body).encode() if body is not None else None)
    h = {'Authorization': 'Bearer ' + bearer, 'apikey': ANON, 'Content-Type': 'application/json', 'User-Agent': 'curl/8', **(extra or {})}
    try:
        r = urllib.request.urlopen(urllib.request.Request(url, data, h, method=method))
        raw = r.read()
        return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def stripe(path, data=None, method=None):
    body = urllib.parse.urlencode(data).encode() if data else None
    try:
        return json.load(urllib.request.urlopen(urllib.request.Request('https://api.stripe.com/v1/' + path, body, {'Authorization': 'Bearer ' + SK}, method=method)))
    except urllib.error.HTTPError as e:
        raise AssertionError(('stripe', path, e.code, e.read().decode()[:300]))


def hook(event, secret=WHSEC):
    body, t = json.dumps(event), int(time.time())
    sig = hmac.new(secret.encode(), f'{t}.{body}'.encode(), hashlib.sha256).hexdigest()
    return call(f'{URL}/functions/v1/stripeWebhook', body.encode(), extra={'Stripe-Signature': f't={t},v1={sig}'})


fn = lambda name, body: call(f'{URL}/functions/v1/{name}', body)
sql = lambda q: call(f'https://api.supabase.com/v1/projects/{REF}/database/query', {'query': q}, bearer=TOKEN)[1]

email, pw = f'cps-selftest-{int(time.time())}@example.com', 'Selftest-' + str(time.time_ns())
state = lambda: sql(f"select subscription_status, subscription_plan from public.customer where email = '{email}'")[0]


def wait(want, secs=120):
    end = time.time() + secs
    while state() != want:
        assert time.time() < end, ('Stripe event did not reach the tenant', want, state())
        time.sleep(3)


st, reg = fn('registerCustomer', {'email': email, 'password': pw, 'full_name': 'Self Test'})
assert st == 200, (st, reg)
tok, evt, cus = reg['session_token'], f'evt_selftest_{time.time_ns()}', None
try:
    before = state()
    sql(f"update public.customer set trial_ends_at = now() - interval '1 day' where email = '{email}'")
    st, ses = fn('getCustomerSession', {'session_token': tok})
    assert ses['supabase_session'] is None, 'lapsed tenant still gets a data session'

    event = {'id': evt, 'object': 'event', 'type': 'checkout.session.completed', 'data': {'object': {
        'id': 'cs_selftest', 'object': 'checkout.session', 'mode': 'subscription', 'customer': None,
        'metadata': {'plan': 'solo', 'user_email': email}}}}
    st, r = hook(event, 'whsec_wrong')
    assert st == 400 and state() == before, ('forged signature accepted', st, r, state())
    st, r = hook(event)
    assert st == 200 and not r.get('duplicate'), ('signed checkout rejected', st, r)
    assert state() == {'subscription_status': 'active', 'subscription_plan': 'solo'}, ('checkout did not activate', state())
    st, ses = fn('getCustomerSession', {'session_token': tok})
    st, _ = call(f'{URL}/rest/v1/job', {'job_name': 'selftest', 'contract_value': 1, 'estimated_cost': 1}, ses['supabase_session']['access_token'])
    assert st == 201, ('paid tenant still locked out', st, _)
    st, r = hook(event)
    assert st == 200 and r.get('duplicate'), ('replay processed twice', st, r)

    # The deployed price ids are only readable as digests; they must be the live $49 / $99 prices.
    deployed = {s['name']: s['value'] for s in call(f'https://api.supabase.com/v1/projects/{REF}/secrets', bearer=TOKEN)[1]}
    prices = {hashlib.sha256(p['id'].encode()).hexdigest(): p for p in stripe('prices?limit=100')['data']}
    solo, pro = (prices.get(deployed[n]) for n in ('STRIPE_SOLO_PRICE_ID', 'STRIPE_PRO_PRICE_ID'))
    assert solo and solo['active'] and solo['unit_amount'] == 4900, ('deployed solo price', solo)
    assert pro and pro['active'] and pro['unit_amount'] == 9900, ('deployed pro price', pro)

    # Real delivery, signed by Stripe: proves the endpoint's signing secret and the subscription path.
    cus = stripe('customers', {'email': email, 'description': 'CPS webhook self-check, safe to delete'})['id']
    sub = stripe('subscriptions', {'customer': cus, 'items[0][price]': pro['id'], 'trial_period_days': 1})['id']
    stripe('subscriptions/' + sub, {'metadata[selftest]': '1'})
    wait({'subscription_status': 'active', 'subscription_plan': 'pro'})
    stripe('subscriptions/' + sub, method='DELETE')
    wait({'subscription_status': 'canceled', 'subscription_plan': 'pro'})
finally:
    if cus: stripe('customers/' + cus, method='DELETE')
    st, d = fn('deleteCustomerAccount', {'session_token': tok, 'password': pw})
    sql(f"delete from public.stripe_event where id = '{evt}'")
assert st == 200 and d.get('success'), ('delete', st, d)
left = sql(f"select count(*) as n from public.customer where email = '{email}'")[0]
assert left['n'] == 0, ('left behind', left)
print('OK: checkout activates and lifts paywall; forged signature and replay rejected; Stripe delivered updated + deleted')
