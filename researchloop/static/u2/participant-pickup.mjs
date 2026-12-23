import {PickupController} from './pickup.mjs';

// Participant pointer previews are deliberately separate from the explicit keyboard picker.
// Keep the shared controller unchanged for researcher and other consumers.
export class ParticipantPickupController extends PickupController{
 pick(source){
  const pointer=!!this.pending;
  this.root.dataset.pointerPickup=String(pointer);
  const targets=this.targets;
  if(pointer)this.targets=targets.filter(t=>!t.node.classList.contains('u2-reorder-target'));
  try{super.pick(source);}finally{this.targets=targets;}
  if(pointer){this.bar.hidden=true;for(const t of targets)if(t.node.classList.contains('u2-reorder-target'))t.node.dataset.dropValid=String(!this.eligible(source,t));}
 }
 key(event){
  if(event.key!=='Enter'&&event.key!==' ')return super.key(event);
  if(event.defaultPrevented||!this.source||this.busy||['INPUT','TEXTAREA','SELECT'].includes(event.target.tagName))return;
  // Let the Cancel button's native keyboard click clear pickup and restore focus.
  if(event.target===this.bar.querySelector('[data-testid="pickup-cancel"]'))return;
  event.preventDefault();
  // Tab can move focus away from an arrow/pointer preview. Only the focused
  // registered destination can authorize a keyboard drop.
  const target=this.targets.find(t=>t.node===event.target);
  if(target&&!this.pending){this.select(target);this.release();}
 }
 pointerUp(event){
  if(this.pending&&event.pointerId===this.pending.pointer&&(!this.current||this.eligible(this.source,this.current))){this.cancel();return;}
  super.pointerUp(event);
 }
 clear(){super.clear();delete this.root.dataset.pointerPickup;}
}
