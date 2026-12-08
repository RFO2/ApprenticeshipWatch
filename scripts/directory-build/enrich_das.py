# RFO2: enrich DAS records with county/region/lat-lon and site trade categories
import json,re,csv
Z={}
for row in csv.reader(open('US.txt'),delimiter='\t'):
    Z[row[1]]=dict(state=row[4],county=row[5],lat=float(row[9] or 0),lon=float(row[10] or 0),place=row[2])
BAY={'Alameda','Contra Costa','Marin','Napa','San Francisco','San Mateo','Santa Clara','Solano','Sonoma'}
SOCAL={'Imperial','Kern','Los Angeles','Orange','Riverside','San Bernardino','San Diego','San Luis Obispo','Santa Barbara','Ventura'}
raw=json.load(open('das_detail_raw.json'))
recs=json.load(open('das_programs.json'))
def trade_cat(r):
    s=(r['occupation']+' | '+r['industry']+' | '+r['program_name']).lower()
    rules=[('Pre-Apprenticeship (Multi-Trade)',r'construction preapprentice|multi-craft core|\bmc3\b'),('Firefighter & Public Safety',r'firefight|fire fighter|fire apparatus|fire engineer|fire medic|peace officer|correctional|dispatcher|emergency medical|\bemt\b|paramedic'),
     ('Lineman & Utility',r'line(man|men|worker)|lineworker|line clearance|tree trim|substation|meter|utility|lineman|cable splic|groundm|power line|electric, gas'),
     ('Elevator Constructors',r'elevator'),('Fire Protection',r'sprinkler|fire protection'),
     ('Sound & Communication / Low Voltage',r'sound|communication|low voltage|telecom|fiber|vdv|installer technician|alarm'),
     ('Electrical',r'electric|wireman|electrician'),
     ('HVAC & Sheet Metal',r'sheet metal|hvac|refrigeration|air condition|testing.*balanc'),
     ('Pipe & Plumbing',r'plumb|pipe|steamfit|pipefit'),
     ('Insulation',r'insulat|asbestos'),('Boilermakers',r'boilermak'),
     ('Ironworkers',r'ironwork|\biron\b|rebar|reinforcing|structural steel'),
     ('Heavy Equipment & Operating Engineers',r'operating engineer|equipment operator|crane|heavy duty repair|grade checker|dredge|surveyor|inspector|construction equipment|pile'),
     ('Stationary Engineers',r'stationary engineer|building engineer'),
     ('Carpenters, Millwrights & Drywall',r'carpent|millwright|drywall|lather|acoustical|cabinet|floor|framer|scaffold|pile driv|interior systems'),
     ('Laborers',r'laborer|hazardous waste|asphalt|landscape'),
     ('Cement Masons, Plasterers & Masonry',r'cement mason|plaster|brick|block|mason|tile|terrazzo|marble|stone'),
     ('Painters, Glaziers & Finishing',r'paint|glaz|drywall finish|taper|decorat|\bsign\b|sign craft'),
     ('Roofers',r'roof|waterproof'),
     ('Teamsters & Drivers',r'teamster|truck|driver|transit|bus operator|mechanic.*transit'),
     ('Healthcare',r'health|medical|nurs|pharm|dental|patient|clinical|surgical|phlebot|behavioral|caregiver|home care|care aide'),
     ('Tech & IT',r'information tech|software|developer|cyber|data analy|data sci|network|it support|help desk|cloud|computer|programmer|\bweb\b|it specialist|it technician|technical support|systems admin|devops|\bai\b|machine learning|ux|product manag'),
     ('Automotive',r'automotive|auto |vehicle|diesel|collision|body repair|tire|smog'),
     ('Manufacturing & Machinist',r'machin|cnc|tool|die maker|mechatron|manufactur|welder|weld|fabricat|maintenance mech|industrial maint'),
     ('Culinary & Hospitality',r'cook|culinary|chef|food|baker|hospitality|hotel|eating'),
     ('Maritime & Aviation',r'shipwright|shipfitter|\bmarine\b|maritime|aircraft|aviation|airframe|\bport of\b|longshore|\bship\b|mariner|deckhand|boat'),
     ('Education & Childcare',r'teacher|child|education|paraprofessional|tutor'),
     ('Cosmetology & Personal Services',r'barber|cosmetolog|esthetic|nail|personal services|hair'),
     ('Entertainment',r'motion picture|studio|stagehand|theat|grip|projection'),
     ('Water & Wastewater',r'water|wastewater|treatment plant'),
     ('Agriculture & Forestry',r'agricult|forest|farm|enology|vitic|logging|pest'),
     ('Business, Admin & Public Sector',r'business|account|marketing|manager|clerk|human resource|analyst|sheriff|government')]
    for c,p in rules:
        if re.search(p,s): return c
    return 'Other'
for r in recs:
    ci=raw[r['das_occ_id']][raw[r['das_occ_id']].index('Contact information:')+1:]
    try: ci=ci[:ci.index('Contact person:')]
    except ValueError: pass
    r['sponsor_line']=ci[0] if ci else ''
    r['address']=', '.join(ci[1:])
    last=ci[-1] if ci else ''
    m=re.search(r'^(.*?),\s*([A-Z]{2})\s+(\d{5})',last)
    r['city'],r['state'],r['zip']=(m.group(1).strip(),m.group(2),m.group(3)) if m else ('','',re.findall(r'\b\d{5}\b',last)[-1] if re.findall(r'\b\d{5}\b',last) else '')
    z=Z.get(r['zip'])
    r['county']=(z['county'].replace('City and County of ','') if z else ''); r['lat']=z['lat'] if z else None; r['lon']=z['lon'] if z else None
    if z and z['state']!='CA': r['region']='Out of state'
    elif r['county'] in BAY: r['region']='SF Bay Area'
    elif r['county'] in SOCAL: r['region']='Southern California'
    elif r['county']: r['region']='Northern/Central California'
    else: r['region']='Unknown'
    cs=set(r['counties_served'])
    r['serves_bay_area']=bool(cs & BAY); r['bay_counties_served']=sorted(cs&BAY)
    r['statewide']=len(cs)>=50
    r['trade_category']=trade_cat(r)
json.dump(recs,open('das_programs.json','w'),indent=1)
import collections
print(collections.Counter(r['region'] for r in recs)); print(collections.Counter(r['trade_category'] for r in recs).most_common())
print('serves bay:',sum(r['serves_bay_area'] for r in recs),'statewide:',sum(r['statewide'] for r in recs))
print([ (r['program_name'],r['address']) for r in recs if r['region']=='Unknown'][:15])
