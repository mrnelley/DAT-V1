import { useRef, useState } from 'react';
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMediaQuery } from '@mui/material';
import { Status } from './ui.jsx';

const verticalOnly = ({ transform }) => ({ ...transform, x: 0 });
const instructions = { draggable: 'To reorder a priority, press Space. Use the up and down arrow keys to move it. Press Space to save its position, or Escape to cancel.' };

export default function WeeklyPriorityList({ entries, disabled, onEdit, onReorder, onSorting, renderEntry }) {
  const [activeId, setActiveId] = useState(null), [overId, setOverId] = useState(null);
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const original = useRef(entries);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const position = id => original.current.findIndex(e => e.id === id) + 1;
  const title = id => original.current.find(e => e.id === id)?.title || 'Priority';
  const finish = () => { setActiveId(null); setOverId(null); onSorting(false); };
  const active = entries.find(e => e.id === activeId);
  const announcements = {
    onDragStart: ({ active }) => `${title(active.id)} picked up, position ${position(active.id)} of ${entries.length}.`,
    onDragOver: ({ active, over }) => over ? `${title(active.id)}, position ${position(over.id)} of ${entries.length}.` : undefined,
    onDragEnd: ({ active, over }) => over ? `${title(active.id)} dropped at position ${position(over.id)}. Saving order.` : 'Reordering cancelled.',
    onDragCancel: () => 'Reordering cancelled. Order unchanged.',
  };
  return <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[verticalOnly]} accessibility={{ announcements, screenReaderInstructions: instructions }}
    onDragStart={({active})=>{original.current=entries;setActiveId(active.id);setOverId(active.id);onSorting(true);}}
    onDragOver={({over})=>setOverId(over?.id || null)} onDragCancel={finish}
    onDragEnd={({active,over})=>{finish();if(over && active.id!==over.id)onReorder(arrayMove(entries,entries.findIndex(e=>e.id===active.id),entries.findIndex(e=>e.id===over.id)),active.id);}}>
    <SortableContext items={entries.map(e=>e.id)} strategy={verticalListSortingStrategy}>
      <ol className="weekly-priority-list" aria-label="Priority order">{entries.map((entry,index)=><SortablePriority key={entry.id} entry={entry} index={index} onEdit={disabled || activeId ? undefined : onEdit} disabled={disabled || entries.length<2} reducedMotion={reducedMotion} targeted={activeId && overId===entry.id && activeId!==entry.id}>{renderEntry(entry)}</SortablePriority>)}</ol>
    </SortableContext>
    <DragOverlay adjustScale={false} dropAnimation={reducedMotion ? null : {duration:200,easing:'cubic-bezier(0.2, 0.8, 0.2, 1)'}}>{active && <div className="weekly-priority-overlay" aria-hidden="true"><span className="weekly-grip">⠿</span><strong>{active.title}</strong><Status value={active.status}/></div>}</DragOverlay>
  </DndContext>;
}
function SortablePriority({ entry, index, onEdit, disabled, targeted, reducedMotion, children }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id:entry.id, disabled, transition:reducedMotion ? null : {duration:200,easing:'cubic-bezier(0.2, 0.8, 0.2, 1)'} });
  const openCard = event => {
    if (event.target.closest('button, a, details, input, select, textarea, [role="button"]') || window.getSelection()?.toString()) return;
    onEdit(entry.id);
  };
  return <li onClick={onEdit ? openCard : undefined} ref={setNodeRef} data-priority-id={entry.id} className={`weekly-priority-card${onEdit ? " is-editable" : ""}${isDragging?' is-dragging':''}${targeted?' is-target':''}`} style={{transform:CSS.Transform.toString(transform),transition}}>
    <header className="weekly-priority-card-heading"><button ref={setActivatorNodeRef} type="button" className="weekly-grip" {...attributes} {...listeners} disabled={disabled} aria-label={`Reorder ${entry.title}`} title="Drag to reorder · Space and arrow keys"><span aria-hidden="true">⠿</span></button><span className="priority-number" aria-label={`Priority ${index+1}`}>{index+1}</span><h4>{onEdit ? <button type="button" className="weekly-edit-priority" aria-label={`Edit priority ${entry.title}`} onClick={()=>onEdit(entry.id)}>{entry.title}</button> : entry.title}</h4><Status value={entry.status}/></header>
    <div className="weekly-priority-card-content">{children}</div>
  </li>;
}
