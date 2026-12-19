import struct, sys, datetime as dt
import os; sys.path.insert(0,os.path.dirname(__file__))
from fitp import parse, val
p=sys.argv[1]; d=open(p,'rb').read()
def crc16(data,crc=0):
    T=[0x0000,0xCC01,0xD801,0x1400,0xF001,0x3C00,0x2800,0xE401,0xA001,0x6C00,0x7800,0xB401,0x5000,0x9C01,0x8801,0x4400]
    for b in data:
        t=T[crc&0xF]; crc=(crc>>4)&0x0FFF; crc=crc^t^T[b&0xF]
        t=T[crc&0xF]; crc=(crc>>4)&0x0FFF; crc=crc^t^T[(b>>4)&0xF]
    return crc
hs=d[0]; ds=struct.unpack('<I',d[4:8])[0]
print('header size',hs,'sig',d[8:12],'data size',ds,'total',len(d))
print('header CRC ok:',crc16(d[:12])==struct.unpack('<H',d[12:14])[0])
print('file CRC ok  :',crc16(d[:-2])==struct.unpack('<H',d[-2:])[0], '| sizes consistent:',hs+ds+2==len(d))
m=parse(p)
E=dt.datetime(1989,12,31,tzinfo=dt.timezone.utc)
print({g:len(l) for g,l in m.items()})
def dec(g,i=0):
    f,a,r=m[g][i]; return {fid:val(r[fid],bt,a) for fid,sz,bt in f}
for g in (0,23,18,19,34): 
    x=dec(g); print(g,x)
recs=[dec(20,i) for i in range(len(m[20]))]
ts=[r[253] for r in recs]; print('records',len(recs),'first',E+dt.timedelta(seconds=ts[0]),'last',E+dt.timedelta(seconds=ts[-1]))
import collections; gaps=[b-a for a,b in zip(ts,ts[1:]) if b-a>1]; print('gaps (s):',gaps)
rr=[]
for f,a,r in m[78]:
    raw=r[0]; vals=struct.unpack('<5H',raw); rr+= [v for v in vals if v!=0xFFFF]
print('hrv values',len(rr),'first5',rr[:5],'min/max',min(rr),max(rr))
