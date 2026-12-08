# RFO2: scrape CA DIR DAS public program search (list, county coverage, detail pages)
import re,html,json,urllib.parse,urllib.request,concurrent.futures as cf,time,os
UA="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36"
B="https://www.dir.ca.gov/databases/das/"
def get(u,tries=3):
    for k in range(tries):
        try:
            r=urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':UA}),timeout=40)
            return r.read().decode('latin-1')
        except Exception as e:
            time.sleep(2+k*3)
    return ''
def listing(county='All'):
    s=get(B+"aigstart.asp?VarType=%25%25%25&Submit=Search&VarCounty="+urllib.parse.quote(county))
    rows=re.findall(r'<tr>\s*<td><strong><a href="results_aigdetail.asp\?varOccId=(\d+)">(.*?)</a></strong></td>\s*<td>(.*?)</td>\s*<td>(.*?)</td>',s,re.S)
    return [(i,html.unescape(o).strip(),html.unescape(c).strip(),t.strip()) for i,o,c,t in rows]
counties=re.findall(r'<option[^>]*>\s*([A-Z][A-Za-z ]+?)\s*</option>',get(B+"aigstart.asp?VarType=%25%25%25&Submit=Search&VarCounty=All"))
counties=[c for c in dict.fromkeys(counties) if c not in('All','All Programs','Apprenticeship','Pre-Apprenticeship','On-The-Job-Training')]
print(len(counties),counties[:5])
allrows=listing('All'); print('all',len(allrows))
cov={}
with cf.ThreadPoolExecutor(4) as ex:
    for c,rows in zip(counties,ex.map(listing,counties)):
        print(c,len(rows),flush=True)
        for r in rows: cov.setdefault(r[0],[]).append(c)
json.dump({'all':allrows,'coverage':cov,'counties':counties},open('das_list.json','w'))
def detail(i):
    s=get(B+"results_aigdetail.asp?varOccId="+i)
    t=re.sub(r'<script.*?</script>|<style.*?</style>','',s,flags=re.S)
    t=re.sub(r'<br\s*/?>','\n',t); t=re.sub(r'</(tr|p|div|h\d|li|td|dt|dd)>','\n',t)
    t=html.unescape(re.sub(r'<[^>]+>',' ',t))
    L=[re.sub(r'[ \t\xa0]+',' ',l).strip() for l in t.split('\n')]; L=[l for l in L if l]
    try: a=L.index('Occupation:'); b=max(k for k,l in enumerate(L) if l.startswith('Veteran Benefits'))+2
    except Exception: return i,None
    return i,L[a:b]
det={}
with cf.ThreadPoolExecutor(5) as ex:
    for n,(i,L) in enumerate(ex.map(detail,[r[0] for r in allrows])):
        det[i]=L
        if n%100==0: print('detail',n,flush=True)
json.dump(det,open('das_detail_raw.json','w'))
print('done',sum(1 for v in det.values() if v))
