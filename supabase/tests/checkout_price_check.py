# Self-check against the live project: the Billing buttons open a Stripe Checkout that charges the advertised
# price (Solo $49, Pro $99 per month) with only the remaining in-app trial. Nothing is paid: the checkout
# sessions are expired and the throwaway account is deleted.
# Run from the repo root: python supabase/tests/checkout_price_check.py
import json, time, urllib.request, urllib.parse, urllib.error

env = lambda p: dict(l.strip().split('=', 1) for l in open(p, encoding='utf-8') if '=' in l and not l.startswith('#'))
pub = env('.env.local')
URL, ANON = pub['VITE_SUPABASE_URL'].strip(), pub['VITE_SUPABASE_PUBLISHABLE_KEY'].strip()
SK = env('supabase/.env')['STRIPE_SECRET_KEY'].strip()
ADVERTISED = {'solo': 4900, 'pro': 9900}  # cents per month, as shown on Pricing and Billing


def post(url, body, headers, form=False):
    data = urllib.parse.urlencode(body).encode() if form else json.dumps(body).encode()
    try:
        r = urllib.request.urlopen(urllib.request.Request(url, data, {'User-Agent': 'curl/8', **headers}))
        return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


fn = lambda name, body: post(f'{URL}/functions/v1/{name}', body, {'Authorization': 'Bearer ' + ANON, 'apikey': ANON, 'Content-Type': 'application/json'})


def stripe(path, body=None):
    req = urllib.request.Request('https://api.stripe.com/v1/' + path, urllib.parse.urlencode(body).encode() if body is not None else None, {'Authorization': 'Bearer ' + SK})
    return json.load(urllib.request.urlopen(req))


email, pw = f'cps-selftest-{int(time.time())}@example.com', 'Selftest-' + str(time.time_ns())
st, reg = fn('registerCustomer', {'email': email, 'password': pw, 'full_name': 'Self Test'})
assert st == 200, (st, reg)
tok = reg['session_token']
seen = {}
try:
    st, bad = fn('stripeCheckout', {'plan': 'enterprise', 'session_token': tok})
    assert st == 400, ('unknown plan accepted', st, bad)
    st, bad = fn('stripeCheckout', {'plan': 'solo', 'session_token': 'not-a-session'})
    assert st == 401, ('checkout without a valid session', st, bad)
    for plan, cents in ADVERTISED.items():
        st, out = fn('stripeCheckout', {'plan': plan, 'session_token': tok})
        assert st == 200 and out['url'].startswith('https://checkout.stripe.com/'), (plan, st, out)
        s = next(x for x in stripe('checkout/sessions?limit=5&expand[]=data.line_items&' + urllib.parse.urlencode({'customer_details[email]': email}))['data']
                 if x['metadata'].get('plan') == plan)
        try:
            price = s['line_items']['data'][0]['price']
            assert (price['unit_amount'], price['currency'], price['recurring']['interval']) == (cents, 'usd', 'month'), (plan, price)
            assert s['livemode'] and s['mode'] == 'subscription' and s['customer_email'] == email, (plan, s['mode'], s['livemode'])
            assert s['amount_total'] == 0, (plan, 'trial checkout should charge nothing today', s['amount_total'])
            seen[plan] = price['unit_amount']
        finally:
            stripe(f"checkout/sessions/{s['id']}/expire", {})
finally:
    st, d = fn('deleteCustomerAccount', {'session_token': tok, 'password': pw})
assert st == 200 and d.get('success'), ('delete', st, d)
print('OK: checkout opens at', seen, 'cents/month, $0 due during trial; bad plan and bad session rejected')
