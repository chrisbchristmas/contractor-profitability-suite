"""Usage: python scripts/traffic_report.py [days=7]  (needs SUPABASE_ACCESS_TOKEN in env)"""
import json,os,sys,urllib.request
d=int(sys.argv[1]) if len(sys.argv)>1 else 7
def q(sql):
    r=urllib.request.Request('https://api.supabase.com/v1/projects/nykavwrtwxrrumzygibd/database/query',json.dumps({'query':sql}).encode(),{'Authorization':'Bearer '+os.environ['SUPABASE_ACCESS_TOKEN'],'Content-Type':'application/json','User-Agent':'curl/8'})
    return json.load(urllib.request.urlopen(r))
w=f"created_date > now() - interval '{d} days'"
print("daily:",q(f"select created_date::date d,count(*) views,count(distinct session_id) visitors from page_view where {w} group by 1 order by 1"))
print("top pages:",q(f"select path,count(*) n from page_view where {w} group by 1 order by 2 desc limit 10"))
print("sources:",q(f"select coalesce(utm_source,referrer_host,'direct') src,count(distinct session_id) visitors from page_view where {w} group by 1 order by 2 desc limit 10"))
