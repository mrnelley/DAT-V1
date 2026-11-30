import { useEffect, useRef } from 'react';

// Pointer dragging works on mouse, pen and touch. Clicking the grip opens the
// same destination chooser, so copying never depends on a drag gesture.
export default function WorkspaceDragHandle({metric,sourceId,disabled,onTarget,onDrop,onChoose}) {
  const drag=useRef(null), suppressClick=useRef(false);
  const clean=()=>{drag.current?.preview?.remove();drag.current=null;onTarget('');};
  useEffect(()=>{const escape=event=>{if(event.key==='Escape' && drag.current){suppressClick.current=true;clean();}};window.addEventListener('keydown',escape);return()=>{window.removeEventListener('keydown',escape);drag.current?.preview?.remove();};},[]);
  return <button type="button" className="kpi-drag-handle" disabled={disabled} aria-label={'Move or copy '+metric.name} title="Drag to another workspace, or click to choose" onClick={()=>{if(suppressClick.current){suppressClick.current=false;return;}onChoose();}}
    onPointerDown={event=>{if(disabled || event.button!==0)return;suppressClick.current=false;drag.current={x:event.clientX,y:event.clientY};event.currentTarget.setPointerCapture(event.pointerId);}}
    onPointerMove={event=>{
      const state=drag.current;if(!state)return;
      if(!state.preview && Math.hypot(event.clientX-state.x,event.clientY-state.y)<7)return;
      event.preventDefault();
      if(!state.preview){state.preview=document.createElement('div');state.preview.className='kpi-drag-preview pointer-preview';state.preview.textContent=metric.name;state.preview.setAttribute('aria-hidden','true');document.body.appendChild(state.preview);suppressClick.current=true;}
      state.preview.style.transform=`translate(${event.clientX+14}px,${event.clientY+14}px)`;
      const target=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-workspace-id]')?.dataset.workspaceId;
      state.target=target && target!==sourceId?target:'';onTarget(state.target);
      if(event.clientY<60)window.scrollBy(0,-16);else if(event.clientY>window.innerHeight-60)window.scrollBy(0,16);
    }}
    onPointerUp={event=>{const state=drag.current;if(!state)return;const target=state.target,wasDragging=!!state.preview;clean();if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);if(wasDragging && target)onDrop(target,metric.id);}}
    onPointerCancel={()=>{suppressClick.current=true;clean();}}
    onLostPointerCapture={()=>{if(drag.current)clean();}}>⠿</button>;
}
