# RFO2: normalize scraped DAS detail pages into structured records
import json,re
raw=json.load(open('das_detail_raw.json')); L=json.load(open('das_list.json'))
labels=['Occupation:','Program Name:','Industry:','Program Type:','Program length:','Starting Wage :','Minimum age:','Education prerequisites:','Additional prerequisites:','Physical requirements:','Exams:','Additional requirements:','Contact information:','Contact person:','Contact phone / e-mail:','Website:','Veteran Benefits Approved:']
recs=[]
for occ,typ_ in [(r[0],r[3]) for r in L['all']]:
    lines=raw.get(occ)
    if not lines: continue
    d={}; cur=None
    for l in lines:
        if l in labels: cur=l.rstrip(':').strip(); d[cur]=[]; continue
        m=next((lb for lb in labels if l.startswith(lb)),None)
        if m: cur=m.rstrip(':').strip(); d[cur]=[l[len(m):].strip()] if l[len(m):].strip() else []; continue
        if cur: d[cur].append(l)
    j=lambda k:' '.join(d.get(k,[])).strip()
    ci=d.get('Contact information',[])
    addr=' '.join(ci[1:]) if len(ci)>1 else ''
    cp=j('Contact phone / e-mail')
    phones=re.findall(r'\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}',cp)
    emails=re.findall(r'[\w.%+/-]+@[\w.-]+\.\w+',cp)
    zipm=re.search(r'\b(\d{5})(?:-\d{4})?\s*$',addr); cityst=re.search(r'([A-Za-z .\'-]+),\s*([A-Z]{2})\s+\d{5}',addr)
    ex=j('Exams')
    recs.append(dict(das_occ_id=occ,occupation=j('Occupation'),program_name=j('Program Name'),industry=j('Industry'),program_type=j('Program Type') or typ_,
      length=j('Program length'),starting_wage=j('Starting Wage'),min_age=j('Minimum age'),education=j('Education prerequisites'),
      additional_prereqs=j('Additional prerequisites'),physical=j('Physical requirements'),written_test='Written Test: Yes' in ex,oral_exam='Oral Exam: Yes' in ex,
      additional_reqs=j('Additional requirements'),sponsor_line=ci[0] if ci else '',address=addr,city=cityst.group(1).strip() if cityst else '',state=cityst.group(2) if cityst else '',
      zip=zipm.group(1) if zipm else '',contact_person=j('Contact person'),phone=phones[0] if phones else '',phones=phones,email=emails[0] if emails else '',
      website=j('Website'),veteran_approved=j('Veteran Benefits Approved'),counties_served=L['coverage'].get(occ,[]),
      source_url=f'https://www.dir.ca.gov/databases/das/results_aigdetail.asp?varOccId={occ}'))
json.dump(recs,open('das_programs.json','w'),indent=1)
import collections
print(len(recs)); print(collections.Counter(r['program_type'] for r in recs)); print(collections.Counter(r['industry'] for r in recs).most_common(30))
print(json.dumps(recs[5],indent=1))
