# RFO2: build programs-master-v2 (DAS registry + US DOL Partner Finder + curated non-registry programs
# RFO2: + human-checked tracker seeds), the D1 import SQL, and the updated tracker sources.json
import json,csv,re,sys,collections,difflib,unicodedata
sys.path.insert(0,'..'); sys.path.insert(0,'.'); sys.path.insert(0,'../../das')
from seed_verdicts import V
from seeds_v2 import F,EXTRA_PATCH,CONTACT
from curated import C
OUT='/workspace/apprenticeshipwatch-audit/'; DEV=OUT+'dev/ApprenticeshipWatch/'
TODAY='2026-12-07'
BAY={'Alameda','Contra Costa','Marin','Napa','San Francisco','San Mateo','Santa Clara','Solano','Sonoma'}
SOCAL={'Imperial','Kern','Los Angeles','Orange','Riverside','San Bernardino','San Diego','San Luis Obispo','Santa Barbara','Ventura'}
def region_of(county,state='CA'):
    if state and state.upper() not in ('CA','CALIFORNIA'): return 'Out of state'
    if county in BAY: return 'SF Bay Area'
    if county in SOCAL: return 'Southern California'
    return 'Northern/Central California' if county else 'Statewide / Multiple'
Z={}
for row in csv.reader(open('../../das/US.txt'),delimiter='\t'):
    Z[row[1]]=dict(state=row[4],county=row[5].replace('City and County of ',''),lat=float(row[9] or 0),lon=float(row[10] or 0))
import importlib.util
spec=importlib.util.spec_from_file_location('en','../../das/enrich_das.py')
src_text=open('../../das/enrich_das.py').read()
tc_src=src_text[src_text.index('def trade_cat'):src_text.index('for r in recs:')]
ns={'re':re}; exec(tc_src,ns); trade_cat=ns['trade_cat']
def slug(s,n=70):
    s=unicodedata.normalize('NFKD',s).encode('ascii','ignore').decode().lower()
    s=re.sub(r'[^a-z0-9]+','-',s).strip('-'); return s[:n].strip('-')
def norm(s):
    s=s.lower().replace('&',' and ')
    s=re.sub(r'\b(j\.?\s?a\.?\s?t\.?\s?c\.?|jatc|j\.a\.c\.|jac|u\.a\.c\.|uac|inc|llc|the|of|for|committee|joint|apprenticeship|apprentice|training|program|trust|fund|counties|county|and)\b',' ',s)
    return re.sub(r'[^a-z0-9]+',' ',s).strip()
def digits(p): return re.sub(r'\D','',p or '')[-10:]


SYN={'ca':'california','calif':'california','no':'northern','norcal':'northern california','orn':'ornamental','struc':'structural','reinf':'reinforcing','int':'international','assoc':'association','elec':'electrical','electricians':'electrical','dist':'district','bencia':'benicia','utilites':'utilities','u':'','a':''}
STOP={'of','the','and','for','inc','llc','co','company','committee','joint','apprenticeship','apprentice','training','program','trust','fund','counties','county','jatc','jac','uac','jatec','j','t','c','e','local','lu','union','area','corporation','corp'}
def toks(s):
    s=re.sub(r'[^a-z0-9 ]+',' ',s.lower().replace('&',' ').replace('.',''))
    out=set()
    for w in s.split():
        w=SYN.get(w,w)
        for p in w.split():
            if p and p not in STOP: out.add(p)
    return out
DAS_TOK=None
LOG=[]
def token_match(nm,x):
    # RFO2: fuzzy match a DOL sponsor to a DAS sponsor by tokens + same city/zip, or shared local number
    global DAS_TOK
    if DAS_TOK is None:
        DAS_TOK=[]
        for k,rs in das_sp.items():
            DAS_TOK.append((k,toks(k),{r['zip'] for r in rs},{(r['city'] or '').lower() for r in rs}))
    t=toks(nm); city=(x['CITY'] or '').strip().lower(); z=(x['ZIP'] or '').strip()[:5]
    if not t: return None
    best=None; bs=0
    for k,tk,zs,cs in DAS_TOK:
        if not tk: continue
        j=len(t&tk)/len(t|tk)
        near=(z in zs) or (city in cs) or (city=='bencia' and 'benicia' in cs)
        nums=({w for w in t if w.isdigit()} & {w for w in tk if w.isdigit()})
        score=j+(0.25 if near else 0)+(0.3 if nums and near else 0)
        if score>bs: bs,best=score,k
    LOG.append((nm,best,round(bs,2))) if 0.55<=bs<0.75 else None
    return best if bs>=0.75 else None

das=json.load(open('../../das/das_programs.json'))
dasd={d['das_occ_id']:d for d in das}
# RFO2: ---- seed mapping (old ids -> new ids, DAS links) RFO2
old_src={s['id']:s for s in json.load(open(DEV+'data/sources.json'))}
seed_das={k:list(v['das']) for k,v in V.items()}
seed_das['ironworkers-377-378-bay']=['4783','9024','9022','9293','5531','9294']; del seed_das['ironworkers-155-norcal']
seed_das['carpenters-ctcnc']=sorted(set(seed_das['carpenters-ctcnc'])|set(seed_das.pop('drywall-lathers-9109')))
seed_das['future-build-east-county']=['10659']
occ2seed={}
for sid,occs in seed_das.items():
    for o in occs: occ2seed.setdefault(o,sid)
SEED_SRC={k:V[k]['src'] for k in V}; SEED_SRC['ironworkers-377-378-bay']='https://www.dir.ca.gov/databases/das/results_aigdetail.asp?varOccId=4783'
SEED_SRC['future-build-east-county']='https://futurebuildec.com/'
TARGETED={ # RFO2: extra official-page checks done Dec 7, 2026 for Bay Area programs new to the site
 '9014':('OPEN','Site banner: "applications for apprenticeship are Now Open" (apply online; must be 18+).','https://www.norcalcementmasonsapprenticeship.org/'),
 '11029':('OPENING_SOON','Women Building the Bay (spring) cohort Feb 16-Apr 23, 2027; in-person info sessions Thu Jan 7 and Thu Jan 14, 2027 at 12:00 PM. Another listed cohort is full.','https://risingsunopp.org/programs/opportunity-build/'),
}
TARGET_SPONSOR={
 'Bricklayers & Allied Crafts Local 3 J.A.T.E.C.':('YEAR_ROUND','Apply in person each weekday from 8:30 a.m. at the Tracy Mason Development Center; bring driver\'s license and Social Security card; pre-apprenticeship applicants take a 1-hour assessment.','https://www.bac3train.com/'),
}
STATUS_MAP={'CHECK_MANUALLY':'CHECK_SITE'}
rows=[]
cols=['id','das_occ_id','tracker_id','name','sponsor','occupation','trade_category','program_type','pathway_type','region','county','address','city','zip','lat','lon','counties_served','bay_area_counties_served','statewide','phone','phone_source','email','email_source','website','website_source','contact_person','application_status','application_window','application_process','min_age','education','written_test','oral_exam','physical_requirements','other_prerequisites','additional_requirements','starting_wage','program_length','veteran_benefits','dol_listed','verification_level','verification_status','verification_notes','verified_on','source_urls','aliases']
def blank(): return {c:'' for c in cols}
for d in das:
    r=blank(); o=d['das_occ_id']
    r.update(id=f"{slug(d['program_name'],55)}-{slug(d['occupation'],35)}-{o}",das_occ_id=o,name=f"{d['program_name']} - {d['occupation']}",sponsor=d['program_name'],occupation=d['occupation'],
      trade_category=d['trade_category'],program_type=d['program_type'].title().replace('On-The-Job-Training','On-the-Job Training'),
      pathway_type={'APPRENTICESHIP':'registered_apprenticeship','PRE-APPRENTICESHIP':'pre_apprenticeship','ON-THE-JOB-TRAINING':'ojt'}.get(d['program_type'],''),
      region=d['region'],county=d['county'],address=d['address'],city=d['city'],zip=d['zip'],lat=d['lat'] or '',lon=d['lon'] or '',
      counties_served='; '.join(d['counties_served']),bay_area_counties_served='; '.join(d['bay_counties_served']),statewide='Yes' if d['statewide'] else 'No',
      phone=d['phone'],phone_source='CA DAS registry' if d['phone'] else '',email=d['email'],email_source='CA DAS registry' if d['email'] else '',
      website=('https://'+d['website'] if d['website'] and not d['website'].lower().startswith('http') else d['website']),website_source='CA DAS registry (link not checked)' if d['website'] else '',
      contact_person=d['contact_person'],application_status='CHECK_SITE',application_window='Not published in the state registry - contact the program.',
      application_process='',min_age=d['min_age'],education=d['education'],written_test='Yes' if d['written_test'] else 'No',oral_exam='Yes' if d['oral_exam'] else 'No',
      physical_requirements=d['physical'],other_prerequisites=d['additional_prereqs'],additional_requirements=d['additional_reqs'],starting_wage=d['starting_wage'],program_length=d['length'],
      veteran_benefits=d['veteran_approved'],dol_listed='',verification_level='registry',
      verification_status='Registry-verified: sponsor, contact, requirements, wage and length match the CA DAS registry today. Application window NOT verified.',
      verification_notes='',verified_on=TODAY,source_urls=d['source_url'])
    if o in TARGETED:
        st,win,u=TARGETED[o]; r.update(application_status=st,application_window=win,verification_level='verified',verification_status='Verified: status/window checked on the official program page today; contact from CA DAS registry.',source_urls=r['source_urls']+' ; '+u)
        if not r['website']: r['website']=u; r['website_source']='official site (checked)'
    if d['program_name'] in TARGET_SPONSOR:
        st,win,u=TARGET_SPONSOR[d['program_name']]; r.update(application_status=st,application_window=win,verification_level='verified',verification_status='Verified: status/window checked on the official program page today; contact from CA DAS registry.',source_urls=r['source_urls']+' ; '+u)
    sid=occ2seed.get(o)
    if sid: r['tracker_id']=sid
    rows.append(r)
# RFO2: ---- tracker seeds: overlay on DAS rows or own rows RFO2
new_sources=[]
for sid,(st,ds,win,lvl) in F.items():
    base_old=old_src.get(sid) or (old_src['ironworkers-155-norcal'] if sid=='ironworkers-377-378-bay' else None)
    ph,em,ad=CONTACT[sid]
    occs=seed_das.get(sid,[])
    linked=[r for r in rows if r['das_occ_id'] in occs]
    vnote=V.get(sid,V.get('ironworkers-155-norcal') if sid.startswith('ironworkers') else {}) or {}
    wage=vnote.get('start_wage','') if sid!='ironworkers-377-378-bay' else '$23.12-$26.04/hr (DAS)'
    srcs=SEED_SRC.get(sid,'')
    lv_text={'verified':'Verified: status, window and contact checked on the official program page today.','partial':'Partially verified: contact confirmed (official site or CA DAS registry); application window not published on the official page.'}[lvl]
    for r in linked:
        if sid=='ironworkers-377-378-bay': nm_alias='Ironworkers Locals 377/378 JATC (Bay Area Field Ironworker) | Ironworkers Locals 377 & 378 | Ironworkers 377 | Ironworkers 378 | IW 377 | IW 378'
        else: nm_alias=' | '.join(x for x in [(EXTRA_PATCH.get(sid,{}).get('name') or (base_old or {}).get('name','')),(base_old or {}).get('local','')] if x)
        nm_alias+=''.join(' | '+a+' '+n for a,n in re.findall(r'\b(IBEW|UA|SMART|IUEC|OE3|IUPAT|Boilermakers|Sprinkler Fitters)\s+(?:Local\s+)?(\d{1,4})\b',nm_alias))
        r['aliases']=(r['aliases']+' | '+nm_alias).strip(' |')
        r.update(tracker_id=sid,application_status=STATUS_MAP.get(st,st),application_window=win or ('Closed; next window not posted.' if st=='CLOSED' else r['application_window']),
          verification_level=lvl,verification_status=lv_text,source_urls=r['source_urls']+' ; '+srcs)
        if ph: r['phone'],r['phone_source']=ph,'official site / CA DAS registry (checked 2026-12-07)'
        if em: r['email'],r['email_source']=em,'official site / CA DAS registry (checked 2026-12-07)'
        if base_old: r['website']=EXTRA_PATCH.get(sid,{}).get('url',base_old['url']); r['website_source']='official site (checked 2026-12-07)'
        if base_old and base_old.get('applicationMethod'): r['application_process']=base_old['applicationMethod']
    if not linked:
        s=dict(old_src.get(sid,{})); s.update(EXTRA_PATCH.get(sid,{}))
        r=blank()
        if sid=='future-build-east-county': pass
        r.update(id=sid,tracker_id=sid,name=s.get('name',sid),sponsor=s.get('local',''),occupation=s.get('subtrade',''),trade_category={'Lineman & Utility':'Lineman & Utility'}.get(s.get('trade',''),s.get('trade','')),
          program_type='Pre-Apprenticeship' if s.get('pathwayType')=='pre_apprenticeship' else ('Pre-Employment Training' if sid=='pge-powerpathway' else 'Apprenticeship'),pathway_type=s.get('pathwayType',''),
          region='SF Bay Area' if sid in('pge-powerpathway','citybuild-academy-sf') else 'Statewide / Multiple',county='San Francisco' if sid=='citybuild-academy-sf' else '',
          phone=ph,phone_source='official site (checked 2026-12-07)' if ph else '',email=em,email_source='official site (checked 2026-12-07)' if em else '',website=s.get('url',''),website_source='official site (checked 2026-12-07)',
          application_status=STATUS_MAP.get(st,st),application_window=win,application_process=s.get('applicationMethod',''),other_prerequisites='; '.join(s.get('prerequisites',[])),starting_wage=wage,
          verification_level=lvl,verification_status=lv_text+' Not a CA DAS registered program.',verified_on=TODAY,source_urls=srcs)
        rows.append(r)
    # RFO2: tracker source entry RFO2
    if sid=='future-build-east-county':
        s={'id':sid,'name':'Future Build East County (Pre-Apprenticeship, MC3)','local':'Future Build / Pittsburg Power Company','trade':'Pre-Apprenticeship','subtrade':'Multi-Craft Core Curriculum (16 weeks, free)',
           'regions':['East Bay'],'url':'https://futurebuildec.com/','infoUrl':'https://futurebuildec.com/','applicationMethod':'Online application (Cohort-based)','typicalWindow':'Cohorts several times a year',
           'baselineStatus':'OPEN','baselineNote':'Applications for Cohort 31 are being accepted; cohort starts January 2027.','prerequisites':['East Contra Costa County resident, 18+','Low-income eligibility for no-cost training (WIOA)'],
           'pathwayType':'pre_apprenticeship','isBayAreaPilot':True,'dateState':'OPEN','alternateRoutes':[],'postTestSteps':[],'openPatterns':['now being accepted'],'closedPatterns':['applications are closed']}
    else:
        s=dict(base_old); s.update({k:v for k,v in EXTRA_PATCH.get(sid,{}).items() if k!='counties'})
        if sid=='ironworkers-377-378-bay':
            s.update(id=sid,name='Ironworkers Locals 377/378 JATC (Bay Area Field Ironworker)',local='Ironworkers Locals 377 & 378',regions=['San Francisco','East Bay','South Bay','Peninsula','North Bay'],
                     url='https://www.ironworkers377.org/',infoUrl='https://www.dir.ca.gov/databases/das/results_aigdetail.asp?varOccId=4783',baselineNote='Window not published.')
    s['baselineStatus']=st if st!='CHECK_MANUALLY' else 'CHECK_MANUALLY'; s['dateState']=ds
    if win: s['baselineNote']=win
    first=next((dasd[o] for o in occs if o in dasd),None)
    s['contact']={'phone':ph,'email':em,'address':ad or (first['address'] if first else ''),'county':(first['county'] if first else ('Contra Costa' if sid=='future-build-east-county' else '')),
                  'lat':first['lat'] if first else None,'lon':first['lon'] if first else None}
    s['dasOccIds']=occs; s['startingWage']=wage
    new_sources.append(s)
# RFO2: ---- curated non-registry programs RFO2
ent=json.load(open('../research_entities.json')); checks=json.load(open('../contact_checks.json'))
chk={(c['value']):c['status'] for c in checks}
for (cid,name,sponsor,cat,path,county,region,key,web,notes) in C:
    e=next((x for x in ent if key.lower() in x['name'].lower()),None)
    ph=(e['phones'][0] if e and e['phones'] else ''); em=(e['emails'][0] if e and e['emails'] else ''); url=web or (e['urls'][0] if e and e['urls'] else '')
    def src_of(v): return '' if not v else ('confirmed on an official page or registry' if chk.get(v)=='verified' else 'research notes - UNVERIFIED')
    r=blank(); r.update(id=cid,name=name,sponsor=sponsor,occupation='',trade_category=cat,program_type={'pre_apprenticeship':'Pre-Apprenticeship','registered_apprenticeship':'Apprenticeship'}.get(path,'Training Pathway (not DAS-registered)'),
      pathway_type=path,region=region,county=county,phone=ph,phone_source=src_of(ph),email=em,email_source=src_of(em),website=url,website_source='research notes (link checked in Dec 7 audit)' if url else '',
      application_status='CHECK_SITE',application_window='Not verified - check the official page.',verification_level='research',
      verification_status='Unverified listing from ApprenticeshipWatch research notes; not in the CA DAS registry. Confirm details on the official page.',
      verification_notes=notes,verified_on=TODAY,source_urls=(url+' ; ' if url else '')+'ApprenticeshipWatch scraping/'+(e['file'] if e else ''))
    rows.append(r)
# RFO2: ---- US DOL Partner Finder sponsors (apprenticeship.gov) RFO2
dol=[x for x in csv.DictReader(open('../oa_partner_sponsors.csv',encoding='utf-8',errors='replace')) if (x['STATE'] or '').strip().upper() in('CA','CALIFORNIA') and x['ORGANIZATION TYPE']=='Sponsor']
das_sp=collections.defaultdict(list)
for r in rows:
    if r['das_occ_id']: das_sp[r['sponsor']].append(r)
das_norm={norm(k):k for k in das_sp}; das_phone={}
for k,rs in das_sp.items():
    for r in rs:
        if digits(r['phone']): das_phone.setdefault(digits(r['phone']),k)
cur_norm={norm(x[2]):x[0] for x in C}

ALIAS=[ # RFO2: manual DOL->DAS aliases where names differ too much for fuzzy matching
 (r'HEAT & FROST INSULATOR.*LOCAL 16','Northern California Heat & Frost Insulators And Allied Workers J.A.C.'),
 (r'^CWA / ACCA','Communications Workers Of America / American Communication Contractors Association (Cwa/Acca) Joint Apprenticeship Committee'),
 (r'CARPENTERS TRAINING TRUST FUND FOR NORTHERN CALIFORNIA','Nor Cal Carpenters Training (Ncct)'),
 (r'DISTRICT COUNCIL 16 GLAZIERS','No. Ca Dc 16 Glaziers, Architectural Metal & Glass Workers Finishing Trades Institute J.A.T.C.'),
 (r'Painters and Tapers JATC of Northern CA','Painters & Decorating Finishing Trades Institute J.A.T.C.'),
 (r'UA Local 342','United Association Local Union 342 J.A.T.C.'),
 (r'Golden Gate Bridge, Highway & Transportation Dist\. and ATU','Golden Gate Bus Coach Operator Jatc'),
 (r'ELEVATORS LOCAL 8 JATC','Northern California Elevator Industry Joint Apprenticeship And Training Committee'),
 (r'PAVEMENT STRIPER, RD SLURRY','Southern California Pavement Striper, Road Slurry, Seal Coat & Highway Maintenance Joint Apprenticeship Committee'),
 (r'Landscape & Irrigation Fitters of Southern California','Southern California Laborers Landscape And Irrigation Fitter Joint Apprenticeship Committee'),
 (r'^Strive Community Health Institute$','Strive Community Health Institute (Strive) Social Science Occupational Health Apprenticeship Program'),
 (r'^CLOVIS COMMUNITY COLLEGE FOOD SAFETY','Clovis Community College Food Safety Apprenticeship Training Committee'),
 (r'^Tile Laying Industry Local 4 JATC','Joint Apprenticeship Committee Tile & Terrazzo Industry'),
 (r'VTA Operations Career Ladders','Santa Clara Valley Transportation Authority'),
]
DOL_GROUP=[ # RFO2: collapse duplicate DOL rows for the same organization
 (r'^PACIFIC GAS (&|AND) ELECTRIC','Pacific Gas & Electric Company'),
 (r'^(AC Transit|ALAMEDA (&|AND)? ?CONTRA COSTA)','AC Transit (Alameda-Contra Costa Transit District) J.A.C.'),
]
matched=0; added={}
for x in dol:
    nm=' '.join(x['ORGANIZATION NAME'].split()).strip(' "'); n=norm(nm)
    hit=next((t for p,t in ALIAS if re.search(p,nm,re.I)),None) or das_norm.get(n)
    if not hit and digits(x['PHONE']) in das_phone: hit=das_phone[digits(x['PHONE'])]
    if not hit and len(n)>8:
        m=difflib.get_close_matches(n,list(das_norm),n=1,cutoff=0.9)
        if m: hit=das_norm[m[0]]
    if not hit: hit=token_match(nm,x)
    if hit:
        matched+=1
        for r in das_sp[hit]:
            r['dol_listed']='Yes'
            if nm.lower() not in r['aliases'].lower(): r['aliases']=(r['aliases']+' | '+nm).strip(' |')
            if not r['website'] and x['ORGANIZATION URL'].strip(): r['website']=x['ORGANIZATION URL'].strip(); r['website_source']='US DOL Partner Finder (link not checked)'
            if not r['email'] and x['EMAIL'].strip(): r['email']=x['EMAIL'].strip(); r['email_source']='US DOL Partner Finder'
            if 'apprenticeship.gov' not in r['source_urls']: r['source_urls']+=' ; https://www.apprenticeship.gov/partner-finder'
        continue
    cm=next((cid for cn,cid in cur_norm.items() if cn and (cn in n or n in cn) and len(min(cn,n,key=len))>4),None)
    if not cm and re.search(r'LAWRENCE LIVERMORE',nm,re.I): cm='national-labs-crafts'
    if cm:
        for r in rows:
            if r['id']==cm: r['dol_listed']='Yes'; r['source_urls']+=' ; https://www.apprenticeship.gov/partner-finder'
        continue
    g=next((t for p,t in DOL_GROUP if re.search(p,nm,re.I)),None)
    if g: nm=g; n=norm(g)
    key=(n,x['CITY'].strip().lower()) if not g else (n,'')
    if key in added:
        a=added[key]
        for f,v in (('phone',x['PHONE']),('email',x['EMAIL']),('website',x['ORGANIZATION URL'])):
            if not a[f] and v.strip(): a[f]=v.strip(); a[f+'_source']='US DOL Partner Finder'
        continue
    z=Z.get((x['ZIP'] or '').strip()[:5]); county=(x['COUNTY'] or '').replace(' County','').strip() or (z['county'] if z else '')
    r=blank(); r.update(id=f"dol-{slug(nm,60)}-{slug(x['CITY'],20)}",name=nm,sponsor=nm,trade_category=trade_cat({'occupation':'','industry':'','program_name':nm}),program_type='Apprenticeship',
      pathway_type='registered_apprenticeship',region=region_of(county),county=county,address=', '.join(v.strip() for v in (x['ADDRESS'],x['CITY'],'CA '+x['ZIP'].strip()) if v.strip()),city=x['CITY'].strip().title(),zip=x['ZIP'].strip()[:5],
      lat=z['lat'] if z else '',lon=z['lon'] if z else '',phone=x['PHONE'].strip(),phone_source='US DOL Partner Finder' if x['PHONE'].strip() else '',email=x['EMAIL'].strip(),email_source='US DOL Partner Finder' if x['EMAIL'].strip() else '',
      website=x['ORGANIZATION URL'].strip(),website_source='US DOL Partner Finder (link not checked)' if x['ORGANIZATION URL'].strip() else '',contact_person=x['CONTACT PERSON'].strip(),
      application_status='CHECK_SITE',application_window='Not published - contact the sponsor.',dol_listed='Yes',verification_level='listed',
      verification_status='Listed as a registered apprenticeship sponsor on apprenticeship.gov (US DOL Partner Finder, file dated Dec 2, 2026). Not found in the CA DAS public program search on Dec 7, 2026 - confirm the program is active and which occupations it trains before applying.',
      verified_on=TODAY,source_urls='https://www.apprenticeship.gov/partner-finder ; https://www.apprenticeship.gov/sites/default/files/wps/oa_partner_sponsors.csv')
    added[key]=r; rows.append(r)
json.dump(LOG,open('fuzzy_log.json','w'),indent=0)
# RFO2: unique ids RFO2
seen=collections.Counter()
for r in rows:
    seen[r['id']]+=1
    if seen[r['id']]>1: r['id']=f"{r['id']}-{seen[r['id']]}"
for r in rows:
    if r['region']=='Unknown': r['region']='Statewide / Multiple'
order={'SF Bay Area':0,'Northern/Central California':1,'Southern California':2,'Statewide / Multiple':3,'Out of state':4}
lvl_order={'verified':0,'partial':1,'registry':2,'research':3,'listed':4}
rows.sort(key=lambda r:(order.get(r['region'],9),lvl_order[r['verification_level']],r['trade_category'],r['sponsor'],r['occupation']))
with open(OUT+'programs-master-v2.csv','w',newline='') as f:
    w=csv.DictWriter(f,fieldnames=cols); w.writeheader(); [w.writerow(r) for r in rows]
json.dump(dict(generated=TODAY,sources=['CA DIR DAS program registry (all 1,029 programs, scraped 2026-12-07)','US DOL apprenticeship.gov Partner Finder sponsors CSV (dated 2026-12-02)','ApprenticeshipWatch research notes (scraping/*.md)','Official program pages checked 2026-12-07'],
  verification_levels={'verified':'status/window + contact checked on the official page today','partial':'contact confirmed; window not published','registry':'matches CA DAS registry; window not verified','research':'from research notes; unverified','listed':'US DOL sponsor listing only; unverified'},
  count=len(rows),programs=rows),open(OUT+'programs-master-v2.json','w'),indent=1)
json.dump(new_sources,open('sources_v2.json','w'),indent=2)
# RFO2: summary RFO2
print('rows',len(rows),'dol matched rows',matched,'dol added',len(added))
print(collections.Counter(r['region'] for r in rows))
print(collections.Counter(r['verification_level'] for r in rows))
print(collections.Counter(r['application_status'] for r in rows))
print('sources',len(new_sources))
