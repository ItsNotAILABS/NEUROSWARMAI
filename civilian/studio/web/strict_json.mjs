// Bounded JSON parser for local integrity records. Duplicate keys are rejected
// rather than silently overwritten. Objects have no prototype.
export function parseStrictJSON(source,{integerOnly=false,maxChars=4*1024*1024}={}){
  if(typeof source!=="string"||source.length>maxChars)throw new Error("JSON input exceeds size limit");
  let i=0;
  const ws=()=>{while(i<source.length&&" \t\r\n".includes(source[i]))i++};
  const err=()=>{throw new Error("Invalid JSON at character "+i)};
  const number=/-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
  function string(){
    if(source[i]!== '"')err();
    const start=i++;
    while(i<source.length){
      const c=source[i++];
      if(c==='"')return JSON.parse(source.slice(start,i));
      if(c==="\\"){if(i===source.length)err();i++}
      else if(c.charCodeAt(0)<32)err();
    }
    err();
  }
  function value(depth){
    ws();if(depth>32)throw new Error("JSON nesting limit exceeded");
    const c=source[i];
    if(c==='"')return string();
    if(c==="{"){
      i++;ws();const out=Object.create(null);
      if(source[i]==="}"){i++;return out}
      while(true){
        ws();const key=string();
        if(Object.hasOwn(out,key))throw new Error("Duplicate JSON key: "+key.slice(0,80));
        ws();if(source[i++]!==":")err();
        out[key]=value(depth+1);ws();
        if(source[i]==="}"){i++;return out}
        if(source[i++]!==",")err();
      }
    }
    if(c==="["){
      i++;ws();const out=[];
      if(source[i]==="]"){i++;return out}
      while(true){out.push(value(depth+1));ws();if(source[i]==="]"){i++;return out}
        if(source[i++]!==",")err()}
    }
    for(const [literal,result] of [["true",true],["false",false],["null",null]]){
      if(source.startsWith(literal,i)){i+=literal.length;return result}
    }
    number.lastIndex=i;const match=number.exec(source);
    if(!match)err();
    i=number.lastIndex;const token=match[0],n=Number(token);
    if(!Number.isFinite(n)||(integerOnly&&(/[.eE]/.test(token)||!Number.isSafeInteger(n))))
      throw new Error("Invalid JSON number");
    return n;
  }
  const result=value(0);ws();if(i!==source.length)err();return result;
}
