# RFO2: generate D1 import SQL for directory_programs + tracker human verifications
import json
P=json.load(open('/workspace/apprenticeshipwatch-audit/programs-master-v2.json'))
rows=P['programs']; cols=[c for c in rows[0].keys()]
def q(v):
    if v is None or v=='': return "''"
    if isinstance(v,(int,float)): return str(v)
    return "'"+str(v).replace("'","''")+"'"
out=["-- RFO2: directory import generated 2026-12-07 from programs-master-v2.json","DELETE FROM directory_programs;"]
for r in rows:
    vals=[]
    for c in cols:
        v=r[c]
        if c in('lat','lon'): vals.append(str(v) if v not in('',None) else 'NULL')
        else: vals.append(q(v))
    out.append(f"INSERT INTO directory_programs ({','.join(cols)}) VALUES ({','.join(vals)});")
import collections
meta={'count':len(rows),'by_region':collections.Counter(r['region'] for r in rows),'by_level':collections.Counter(r['verification_level'] for r in rows),'generated':'2026-12-07','sources':P['sources']}
out.append("INSERT OR REPLACE INTO directory_meta (key,value) VALUES ('import',"+q(json.dumps(meta))+");")
open('d1_directory_import.sql','w').write('\n'.join(out)+'\n')
# RFO2: tracker verifications (locked) for every tracked program
from seeds_v2 import F
src={s['id']:s for s in json.load(open('sources_v2.json'))}
v=["-- RFO2: human-checked tracker statuses (Dec 7, 2026 audit). Locked so fallback parser matches cannot override."]
for sid,(st,ds,win,lvl) in F.items():
    u=src[sid].get('infoUrl') or src[sid].get('url','')
    note=('Checked on the official program page 2026-12-07. ' + (win or '')).strip()
    v.append(f"INSERT OR REPLACE INTO program_verifications (program_id,status,date_state,announced_window,verified_by,verified_at,verification_notes,source_url,auto_override_locked) VALUES ({q(sid)},{q(st)},{q(ds)},{q(win)},'audit-2026-12-07','2026-12-08T01:00:00Z',{q(note)},{q(u)},1);")
v.append("DELETE FROM program_verifications WHERE program_id IN ('ironworkers-155-norcal','drywall-lathers-9109');")
open('d1_verifications.sql','w').write('\n'.join(v)+'\n')
print(len(rows),'rows; sql bytes',sum(len(x) for x in out))
