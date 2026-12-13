// Static, bounded source analysis. Never executes Ren'Py/Python or resolves
// computed credentials. Only literal comparisons linked to ordinary gameplay
// menu paths and a directly visible gallery effect become new code candidates.
export type TraceSource={file:string;source:string};
export type TraceHit={code:string;file:string;line:number;purpose:"gallery";reason:string;effect:string;entry:string};
export type TraceEvidence={file:string;line:number;entry:string;target:string;status:"linked"|"unresolved"|"excluded"};
export type TraceDiagnostics={menuScopes:number;inputScopes:number;actionScopes:number;excludedScopes:number;unsupportedScopes:number;menuIndicatorFiles:number;outsideIndicatorFiles:number;uncertainIndicatorFiles:number};
type Scope={file:string;name:string;kind:string;line:number;lines:string[];restricted:boolean};
const protectedTerms=/(?:patreon|subscriber|subscription|purchase|payment|premium|licen[cs]e|authenticat|authorization|api[_ ]?key|token|password|supporter|donat|entitlement|dlc|paywall|patron|paid[_ ]?content|access[_ ]?key|secret|redeem|tier)/i;
const safeName=/^[A-Za-z_]\w{0,79}$/;
const safeCode=/^[A-Za-z0-9][A-Za-z0-9 _!?.@#$%+-]{1,79}$/;
const gallery=/gallery|replay/i;
const unlock=/unlock|open all|reveal all/i;
const indent=(s:string)=>s.match(/^[ \t]*/)?.[0].replace(/\t/g,"    ").length??0;
function stripComment(line:string){
  let quote="",escaped=false;
  for(let i=0;i<line.length;i++){
    const ch=line[i];
    if(escaped){escaped=false;continue;}
    if(quote){if(ch==="\\")escaped=true;else if(ch===quote)quote="";continue;}
    if(ch==="#" )return line.slice(0,i);
    if(ch==="'"||ch==='"')quote=ch;
  }
  return line;
}
function body(lines:string[],at:number){
  const out:string[]=[];const level=indent(lines[at]);
  for(let i=at+1;i<lines.length;i++){
    if(!lines[i].trim())continue;
    if(indent(lines[i])<=level)break;
    out.push(lines[i]);
  }
  return out.join("\n");
}
const galleryEffect=(s:string)=>/^\s*(?:\$\s*)?(?:persistent\.)?[A-Za-z_]\w*(?:gallery|replay)\w*\s*=\s*True\s*$/im.test(s)||/^\s*(?:\$\s*)?persistent\.(?:gallery|replay)\w*\s*=\s*True\s*$/im.test(s);
const ordinaryEffects=(s:string)=>s.split("\n").every(l=>!l.trim()||/^\s*(?:\$\s*)?persistent\.[A-Za-z_]\w*(?:gallery|replay)\w*\s*=\s*True\s*$/i.test(l)||/^\s*(?:\$\s*)?persistent\.(?:gallery|replay)\w*\s*=\s*True\s*$/i.test(l)||/^\s*(?:\$\s*)?renpy\.save_persistent\(\)\s*$/.test(l)||/^\s*(?:pass|return(?: True)?)\s*$/.test(l));
// This pass classifies warning placement only. It never reads code values,
// follows validation functions, or overrides the existing exclusion.
function classifyMenuIndicators(src:TraceSource):"menu"|"outside"|"uncertain"{
  if(protectedTerms.test(src.file)||/'''|"""/.test(src.source))return "uncertain";
  const lines=src.source.split(/\r?\n/);
  let menuCount=0,menuIndicator=false,scanned=0;
  for(let i=0;i<lines.length;i++){
    const header=/^(?:screen|label)\s+([A-Za-z_]\w*)\s*(?:\([^)]*\))?\s*:\s*$/.exec(stripComment(lines[i]));
    if(!header)continue;
    if(++scanned>5000)return "uncertain";
    let end=i+1;
    while(end<lines.length&&(!lines[end].trim()||indent(lines[end])>0))end++;
    if(end-i>2000)return "uncertain";
    const block=lines.slice(i,end).join("\n");
    if((gallery.test(header[1])||gallery.test(src.file))&&unlock.test(block)){
      menuCount++;
      if(protectedTerms.test(block))menuIndicator=true;
    }
    i=end-1;
  }
  if(!menuCount)return "uncertain";
  return menuIndicator?"menu":"outside";
}
export function traceGalleryMenus(sources:readonly TraceSource[]){
  const scopes:Scope[]=[];
  const evidence:TraceEvidence[]=[],hits:TraceHit[]=[];
  let limited=false,visits=0;
  const diagnostics:TraceDiagnostics={menuScopes:0,inputScopes:0,actionScopes:0,excludedScopes:0,unsupportedScopes:0,menuIndicatorFiles:0,outsideIndicatorFiles:0,uncertainIndicatorFiles:0};
  const definitions=new Map<string,string|null>();
  for(const src of sources){
    // Count broad gallery UI evidence independently of code extraction.
    // No source text, literals, identifiers or protected checks leave this pass.
    const likelyGallery=gallery.test(src.file)||/^\s*(?:screen|label)\s+\w*(?:gallery|replay)\w*/im.test(src.source);
    const hasUnlock=unlock.test(src.source);
    const excluded=protectedTerms.test(src.file+" "+src.source);
    const multiline=/'''|"""/.test(src.source);
    if(likelyGallery&&hasUnlock){
      diagnostics.menuScopes++;
      if(/\brenpy\.input\s*\(|^\s*input(?:\s|:)/m.test(src.source))diagnostics.inputScopes++;
      if(/\b(?:action|call|jump|use|Function|Show|Call|Jump)\b/.test(src.source))diagnostics.actionScopes++;
      if(excluded){
        diagnostics.excludedScopes++;
        const placement=classifyMenuIndicators(src);
        if(placement==="menu")diagnostics.menuIndicatorFiles++;
        else if(placement==="outside")diagnostics.outsideIndicatorFiles++;
        else diagnostics.uncertainIndicatorFiles++;
      }
      else if(multiline)diagnostics.unsupportedScopes++;
    }
    if(excluded)continue;
    const lines=src.source.split(/\r?\n/).map(stripComment);
    // Reject files containing multiline strings rather than scanning dialogue
    // or embedded examples as executable source.
    if(multiline)continue;
    for(let i=0;i<lines.length;i++){
      const line=lines[i];
      const constant=/^(?:define|default)\s+([A-Za-z_]\w*)\s*=\s*(["'])([^"'\\\r\n]{2,80})\2\s*$/.exec(line);
      if(constant&&safeCode.test(constant[3])&&!protectedTerms.test(constant[1])){
        const name=constant[1];
        definitions.set(name,definitions.has(name)?null:constant[3]);
      }
      const match=/^\s*(screen|label|def)\s+([A-Za-z_]\w*)\s*(?:\([^)]*\))?\s*:\s*$/.exec(line);
      if(!match)continue;
      if(scopes.length>=5000){limited=true;break;}
      let end=i+1;
      while(end<lines.length&&(!lines[end].trim()||indent(lines[end])>indent(line)))end++;
      if(end-i>2000){limited=true;continue;}
      const block=lines.slice(i,end);
      scopes.push({file:src.file,name:match[2],kind:match[1],line:i+1,lines:block,restricted:protectedTerms.test(block.join("\n"))});
    }
  }
  const byName=new Map<string,Scope[]>();
  for(const scope of scopes){const a=byName.get(scope.name)??[];a.push(scope);byName.set(scope.name,a);}
  const add=(ev:TraceEvidence)=>{if(evidence.length<100)evidence.push(ev);else limited=true;};
  function trace(scope:Scope,entry:Scope,seen:Set<string>,depth:number){
    if(++visits>2000||depth>5||seen.size>=32){limited=true;return;}
    if(scope.restricted||seen.has(scope.name))return;
    seen.add(scope.name);
    const inputNames=new Set<string>();
    // A screen input and its guarded button must belong to the same screen.
    // Only accept a single explicit action with no additional side effects.
    const screenInputs = new Set<string>();
    for(const line of scope.lines){
      const input=/^\s*(?:\$\s*)?([A-Za-z_]\w*)\s*=\s*renpy\.input\(/.exec(line);
      if(input&&!protectedTerms.test(input[1]))inputNames.add(input[1]);
      if (scope.kind === "screen") {
        const binding = /^\s*input\s+value\s+ScreenVariableInputValue\(\s*(["'])([A-Za-z_]\w{0,79})\1\s*\)\s*$/.exec(line);
        if (binding) screenInputs.add(binding[2]);
      }
    }
    for(let i=1;i<scope.lines.length;i++){
      const line=scope.lines[i];
      const cond=/^\s*(?:if|elif)\s+([A-Za-z_]\w*)(?:\.(?:strip|lower|upper)\(\))*\s*==\s*(?:(["'])([^"'\\\r\n]{2,80})\2|([A-Za-z_]\w*))\s*:\s*$/.exec(line);
      const reverse=/^\s*(?:if|elif)\s+(["'])([^"'\\\r\n]{2,80})\1\s*==\s*([A-Za-z_]\w*)\s*:\s*$/.exec(line);
      const variable=cond?.[1]??reverse?.[3];
      const code=cond?(cond[3]??definitions.get(cond[4])):reverse?.[2];
      if(variable&&(inputNames.has(variable)||screenInputs.has(variable))&&code&&safeCode.test(code)&&!protectedTerms.test(code)){
        const effect=body(scope.lines,i);
        const button = screenInputs.has(variable) &&
          /^\s*textbutton\s+(["'])[^"'\\\r\n]{1,80}\1\s+action\s+SetField\(\s*persistent\s*,\s*(["'])(?:gallery|replay)\w{0,72}\2\s*,\s*True\s*\)\s*$/.test(effect);
        if (button) {
          if (hits.length < 100) hits.push({
            code, file: scope.file, line: scope.line+i, purpose: "gallery",
            reason: "Gallery screen input → literal comparison → gallery button (static source evidence)",
            effect: "Button sets a gallery/replay flag", entry: entry.name,
          });
          else limited = true;
        } else if(inputNames.has(variable)&&galleryEffect(effect)&&ordinaryEffects(effect)){
          if(hits.length<100)hits.push({code,file:scope.file,line:scope.line+i,purpose:"gallery",reason:"Gallery menu → input → literal comparison → visible gallery flag (static source evidence)",effect:"Enables a gallery/replay flag",entry:entry.name});
          else limited=true;
        }
      }
      // Follow only explicit static menu actions and simple call/jump targets.
      const links=[...line.matchAll(/\b(?:Show|ShowMenu|Call|Jump)\(\s*["']([A-Za-z_]\w*)["']\s*\)|^\s*(?:call|jump)\s+([A-Za-z_]\w*)\s*$|\bFunction\(\s*([A-Za-z_]\w*)\s*\)|^\s*\$\s*([A-Za-z_]\w*)\(\)\s*$/g)];
      for(const link of links){
        const target=link[1]??link[2]??link[3]??link[4];if(!safeName.test(target))continue;
        const choices=byName.get(target);
        const next=choices?.length===1?choices[0]:undefined;
        add({file:scope.file,line:scope.line+i,entry:entry.name,target,status:!next?"unresolved":next.restricted?"excluded":"linked"});
        if(next&&!next.restricted)trace(next,entry,seen,depth+1);
      }
    }
  }
  for(const scope of scopes){
    if(visits>2000){limited=true;break;}
    if(scope.kind!=="screen"&&scope.kind!=="label")continue;
    if(!gallery.test(scope.name+" "+scope.file)||scope.restricted)continue;
    if(!scope.lines.some(line=>unlock.test(line)))continue;
    trace(scope,scope,new Set(),0);
  }
  const unique=new Map<string,TraceHit>();
  for(const hit of hits)unique.set(hit.code+"|"+hit.file+"|"+hit.line,hit);
  return {hits:[...unique.values()],evidence,limited,diagnostics};
}
