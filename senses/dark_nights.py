"""Measurement only, on a branch: every fire pixel on Earth at night from one satellite, and the cloud over each one degree
box. The study's world.py unchanged but for day ranges. python dark_nights.py n20 OUT FIRST LAST"""
import datetime as dt,urllib.parse,h5py,io,re,sys,os,time,numpy as np,urllib.request,concurrent.futures as cf
S=sys.argv[1]; O=sys.argv[2]; H=f"https://noaa-nesdis-{S}-pds.s3.amazonaws.com/"; os.makedirs(O,exist_ok=True)
def get(u):
    for i in range(5):
        try: return urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"tickerz-agent/senses"}),timeout=60).read()
        except Exception as e:
            err=e; time.sleep(1+i)
    raise err
F=["Latitude","Longitude","FireRadiativePower","PersistentAnomalyCategory","SatZenithAngle","PixelArea","AdjacentCloudPixels","Confidence"]
def one(k):
    try: f=h5py.File(io.BytesIO(get(H+k)),"r")
    except Exception: return None,None
    # a clear-sky grid: the sampled mask, at night
    la,lo,m,z=(f["Sampled_"+x][:].ravel() for x in("Latitude","Longitude","FireMask","SolarZenith"))
    q=(z>90)&(la>-90); g=np.stack([la[q],lo[q],m[q]],1).astype("f4")
    n=f["FP_Latitude"].shape[0]
    if not n: return np.zeros((0,len(F)),"f4"),g
    p=np.stack([f["FP_"+x][:].astype("f4") for x in F],1)
    return p[f["FP_Day"][:]==0],g
if __name__=="__main__":
    a,b=(dt.date.fromisoformat(x) for x in sys.argv[3:5])
    for d in (f"{a+dt.timedelta(i):%Y%m%d}" for i in range((b-a).days+1)):
        if os.path.exists(f"{O}/{d}.npz"): continue
        t=time.time(); ks=[];tok=""
        while True:
            x=get(f"{H}?list-type=2&prefix=VIIRS_EFIRE_VIIRSI_EDR/{d[:4]}/{d[4:6]}/{d[6:]}/{tok}").decode(); ks+=re.findall(r"<Key>([^<]*)",x)
            n=re.search(r"<NextContinuationToken>([^<]*)",x)
            if not n: break
            tok="&continuation-token="+urllib.parse.quote(n[1])
        with cf.ThreadPoolExecutor(12) as x: r=list(x.map(one,ks))
        bad=sum(a is None for a,_ in r); r=[y for y in r if y[0] is not None]
        if not r: print(d,"no files",flush=True); continue
        if bad: print(d,bad,"files unread, night not saved: run it again",flush=True); continue   # a missing file would read as no heat
        P=np.concatenate([a for a,_ in r]);G=np.concatenate([g for _,g in r])
        # cloud share by 1 degree box: looks, cloudy looks
        i=((G[:,0]+90).clip(0,179.9).astype(int)*360+(G[:,1]+180).clip(0,359.9).astype(int)); 
        looks=np.bincount(i,minlength=64800).astype("u4"); cl=np.bincount(i[G[:,2]==4],minlength=64800).astype("u4")
        np.savez_compressed(f"{O}/{d}.npz",P=P,looks=looks,cloud=cl,files=len(ks),bad=bad)
        c=P[:,3].astype(int); print(d,len(ks),bad,len(P),{int(v):(int((c==v).sum()),round(float(P[c==v,2].sum()))) for v in np.unique(c)},round(time.time()-t,1),flush=True)
