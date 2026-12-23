// Lucide 1.84.0 (ISC). Official node definitions and provenance in ./lucide-nodes.mjs.
import {nodes} from './lucide-nodes.mjs';
export const iconVersion='1.84.0';
export const iconNames=Object.freeze(Object.keys(nodes));
const namespace='http://www.w3.org/2000/svg';
export function icon(name,{size=20}={}){
 const selected=typeof name==='string'&&Object.hasOwn(nodes,name)?name:'circle-help';
 const svg=document.createElementNS(namespace,'svg');
 const dimension=size===24?24:20;
 for(const [key,value] of Object.entries({viewBox:'0 0 24 24',width:dimension,height:dimension,fill:'none',stroke:'currentColor','stroke-width':2,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false',class:'ds-icon','data-lucide':selected,'data-icon-role':dimension===24?'large':'standard'}))svg.setAttribute(key,String(value));
 for(const [tag,attributes] of nodes[selected]){
  const child=document.createElementNS(namespace,tag);
  for(const [key,value] of Object.entries(attributes))child.setAttribute(key,value);
  svg.append(child);
 }
 return svg;
}
// Replace only a control's graphic. Its label, listeners and target stay owned by the caller.
export function setIcon(control,name,options){control.replaceChildren(icon(name,options));return control;}
export function iconLabel(control,name,label,options){control.setAttribute('aria-label',label);return setIcon(control,name,options);}
export function iconText(control,name,text,{leading=false}={}){
 control.textContent=text;
 if(leading)control.prepend(icon(name));else control.append(icon(name));
 return control;
}
// Only app-authored static markers are hydrated; labels/user data are never parsed.
export function hydrateIcons(root=document){for(const node of root.querySelectorAll('[data-ui-icon]')){const name=node.getAttribute('data-ui-icon');node.removeAttribute('data-ui-icon');node.prepend(icon(name));}}
