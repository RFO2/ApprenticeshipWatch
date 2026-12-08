# RFO2: fetch program pages and print application-related sentences for manual status review
import sys,re,subprocess,html
for u in sys.argv[1:]:
    try:
        t=subprocess.run(['curl','-sL','--max-time','25','-A','Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/131 Safari/537.36',u],capture_output=True,timeout=40).stdout.decode('utf-8','replace')
    except Exception as e:
        print('##',u,'ERR',e); continue
    t=re.sub(r'(?is)<(script|style)[^>]*>.*?</\1>',' ',t); t=html.unescape(re.sub(r'<[^>]+>',' ',t)); t=re.sub(r'\s+',' ',t)
    hits=[m.group(0) for m in re.finditer(r'[^.!?]{0,160}(appl(y|ication)|accepting|recruit|cohort|orientation|interest list|open enrollment)[^.!?]{0,200}',t,re.I)]
    print('##',u,len(t)); seen=set()
    for h in hits[:14]:
        h=h.strip()
        if h[:60] in seen: continue
        seen.add(h[:60]); print('  -',h[:330])
