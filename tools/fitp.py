import struct, sys, collections
def parse(path):
    d=open(path,'rb').read()
    hs=d[0]; dsize=struct.unpack('<I',d[4:8])[0]
    pos=hs; end=hs+dsize
    defs={}; msgs=collections.defaultdict(list)
    while pos<end:
        h=d[pos]; pos+=1
        if h&0x80:
            lt=(h>>5)&3; df=defs[lt]
        elif h&0x40:
            lt=h&0xF; pos+=1
            arch=d[pos]; pos+=1
            gm=struct.unpack('<H' if arch==0 else '>H',d[pos:pos+2])[0]; pos+=2
            n=d[pos]; pos+=1
            fields=[]
            for i in range(n):
                fields.append((d[pos],d[pos+1],d[pos+2])); pos+=3
            dev=[]
            if h&0x20:
                nd=d[pos]; pos+=1
                for i in range(nd):
                    dev.append((d[pos],d[pos+1],d[pos+2])); pos+=3
            defs[lt]=(arch,gm,fields,dev); continue
        else:
            lt=h&0xF; df=defs[lt]
        arch,gm,fields,dev=df
        rec={}
        for fid,sz,bt in fields:
            raw=d[pos:pos+sz]; pos+=sz
            rec[fid]=raw
        for fid,sz,bt in dev: pos+=sz
        msgs[gm].append((fields,arch,rec))
    return msgs
BT={0:'B',1:'b',2:'B',131:'h',132:'H',133:'i',134:'I',136:'f',137:'d',10:'B',139:'H',140:'I'}
def val(raw,bt,arch):
    t=bt&0x1F|(bt&0x80)
    f=BT.get(bt)
    if f is None or len(raw)!=struct.calcsize(f): 
        return None
    v=struct.unpack(('<' if arch==0 else '>')+f,raw)[0]
    return v
if __name__=='__main__':
    m=parse(sys.argv[1])
    for g,l in sorted(m.items()):
        print('msg',g,'count',len(l),'fields',[(f[0],f[1]) for f in l[0][0]])
