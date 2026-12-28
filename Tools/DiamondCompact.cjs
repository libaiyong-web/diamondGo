// 13 bits per pair. No double quotes, escapes or HTML tags in inline data.
function unpack91(s,size){
 const table=new Uint8Array(128),out=new Uint8Array(size);
 for(let c=33,n=0;c<127;c++)if(c!==34&&c!==60&&c!==92)table[c]=n++;
 let v=0,bits=0,p=0;
 for(let i=0;i<s.length;i+=2){
   v|=(table[s.charCodeAt(i)]+91*table[s.charCodeAt(i+1)])<<bits;
   bits+=13;
   while(bits>=8&&p<size){out[p++]=v&255;v>>>=8;bits-=8;}
 }
 return out;
}
module.exports=function compact(html){
 const tag='window.__data="',call='window.base64ToArrayBuffer(window.__data)';
 const start=html.indexOf(tag)+tag.length,end=html.indexOf('"',start);
 if(start<tag.length||end<=start||!html.includes(call))throw Error('Unexpected archive format');
 const src=Buffer.from(html.slice(start,end),'base64');
 if(src.toString('base64')!==html.slice(start,end))throw Error('Invalid archive');
 const abc=[],out=Buffer.alloc(Math.ceil(src.length*8/13)*2);
 for(let c=33;c<127;c++)if(c!==34&&c!==60&&c!==92)abc.push(c);
 let v=0,bits=0,p=0;
 function pair(n){out[p++]=abc[n%91];out[p++]=abc[Math.floor(n/91)]}
 for(const b of src){
   v|=b<<bits;bits+=8;
   if(bits>=13){pair(v&8191);v>>>=13;bits-=13}
 }
 if(bits)pair(v);
 const data=out.toString('ascii');
 if(!src.equals(unpack91(data,src.length)))throw Error('Archive mismatch');
 return (html.slice(0,start)+data+html.slice(end)).replace(call,()=> '('+unpack91.toString()+')(window.__data,'+src.length+')');
}
