// LZO1X block decompressor
module.exports=function lzo1x(src,dst){
  let ip=0,op=0,t,m,state=0,len,dist;
  const lit=n=>{src.copy(dst,op,ip,ip+n);ip+=n;op+=n;};
  const ext=base=>{let n=0;while(src[ip]===0){n+=255;ip++;}return n+base+src[ip++];};
  const match=()=>{let m=op-dist;if(m<0)throw new Error('lzo underrun');if(dist>=len){dst.copy(dst,op,m,m+len);op+=len;}else for(let i=0;i<len;i++)dst[op++]=dst[m++];};
  if(src[ip]>17){t=src[ip++]-17;lit(t);state=t<4?t:4;}
  for(;;){
    t=src[ip++];
    if(t<16){
      if(state===0){len=t===0?ext(15):t;lit(len+3);state=4;continue;}
      const h=src[ip++];
      if(state===4){dist=(h<<2)+(t>>2)+2049;len=3;}else{dist=(h<<2)+(t>>2)+1;len=2;}
      state=t&3;
    }else if(t>=64){
      dist=(src[ip++]<<3)+((t>>2)&7)+1;len=(t>>5)+1;state=t&3;
    }else if(t>=32){
      len=(t&31)||ext(31);len+=2;const v=src[ip]|(src[ip+1]<<8);ip+=2;dist=(v>>2)+1;state=v&3;
    }else{
      len=(t&7)||ext(7);len+=2;const v=src[ip]|(src[ip+1]<<8);ip+=2;dist=((t&8)<<11)+(v>>2);state=v&3;
      if(dist===0)break;dist+=16384;
    }
    match();if(state)lit(state);
  }
  return op;
};
