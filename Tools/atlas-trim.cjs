// Temporary RGBA8 atlas only. Keep all referenced regions, including 2px extrusion.
const fs=require('node:fs'), z=require('node:zlib'), assert=require('node:assert/strict');
const [file,atlas,...skins]=process.argv.slice(2);
assert(file.includes('/.DiamondGoPack.'));
const bytes=fs.readFileSync(file), width=bytes.readUInt32BE(16), height=bytes.readUInt32BE(20);
assert.equal(bytes.subarray(24,29).toString('hex'),'0806000000');
const row=width*4+1, keep=Buffer.alloc(width*height);
let regions=0;
for(const block of fs.readFileSync(atlas,'utf8').trim().split(/\r?\n(?=\S)/).slice(1)){
 const name=block.split(/\r?\n/)[0];
 if(/^(body|side_l|side_r|muzzle)_\d\d$/.test(name)&&!skins.includes(name.slice(-2)))continue;
 let [x,y,w,h]=block.match(/bounds: ([0-9, ]+)/)[1].split(',').map(Number);
 if(block.includes('rotate: 90')) [w,h]=[h,w];
 assert(x+w<=width&&y+h<=height);
 for(let j=Math.max(0,y-2);j<Math.min(height,y+h+2);j++)
   keep.fill(1,j*width+Math.max(0,x-2),j*width+Math.min(width,x+w+2));
 regions++;
}
assert(regions>=skins.length*4);
const data=[],chunks=[];
for(let i=8;i<bytes.length;){
 const n=bytes.readUInt32BE(i),tag=bytes.toString('ascii',i+4,i+8);
 if(tag==='IDAT')data.push(bytes.subarray(i+8,i+8+n));
 else chunks.push(bytes.subarray(i,i+12+n));
 i+=12+n;
}
function paeth(a,b,c){
 const p=a+b-c,u=Math.abs(p-a),v=Math.abs(p-b),w=Math.abs(p-c);
 return u<=v&&u<=w?a:v<=w?b:c;
}
const raw=z.inflateSync(Buffer.concat(data));
assert.equal(raw.length,row*height);
for(let y=0;y<height;y++){
 const start=row*y,filter=raw[start];assert(filter<=4);raw[start]=0;
 for(let i=start+1;i<start+row;i++){
  const a=i>start+4?raw[i-4]:0,b=y?raw[i-row]:0,c=y&&i>start+4?raw[i-row-4]:0;
  raw[i]+=filter===4?paeth(a,b,c):filter===3?(a+b)>>1:filter===2?b:filter===1?a:0;
 }
}
for(let i=0;i<keep.length;i++)if(!keep[i]){
 const at=i*4+Math.floor(i/width)+1;raw.writeUInt32BE(0,at);
}
const zip=z.deflateSync(raw,{level:9}),idat=Buffer.alloc(zip.length+12);
idat.writeUInt32BE(zip.length);idat.write('IDAT',4);zip.copy(idat,8);
idat.writeUInt32BE(z.crc32(idat.subarray(4,-4)),idat.length-4);
const end=chunks.pop();
fs.writeFileSync(file,Buffer.concat([bytes.subarray(0,8),...chunks,idat,end]));
console.log('Atlas retained regions:',regions,'IDAT:',zip.length);
