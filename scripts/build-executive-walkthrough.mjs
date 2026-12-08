import fs from 'node:fs';
import path from 'node:path';
const root=process.cwd();
const original=fs.readFileSync(path.join(root,'deliverables/launch-training/compass-weekly-launch.html'),'utf8');
const style=original.match(/<style>([\s\S]*?)<\/style>/)[1];
const controller=original.match(/<script>([\s\S]*?)<\/script>/)[1].replace("deck.style.height=(slide.offsetHeight*scale)+'px';","deck.style.height=(slide.offsetHeight*scale)+'px';window.scrollTo(0,0);");
const logos=[...original.matchAll(/<img[^>]*src="([^"]+)"/g)].map(m=>m[1]);
const reverse=logos[0],primary=logos[1];
const cards=(items)=>`<div class="exec-columns">${items.map(([title,text])=>`<article><h3>${title}</h3><p>${text}</p></article>`).join('')}</div>`;
const rows=(items)=>`<div class="exec-rows">${items.map(([title,text])=>`<div><h3>${title}</h3><p>${text}</p></div>`).join('')}</div>`;
const steps=(items)=>`<ol class="exec-steps">${items.map(([title,text])=>`<li><strong>${title}</strong><span>${text}</span></li>`).join('')}</ol>`;
const callout=(text)=>`<div class="exec-callout">${text}</div>`;
const table=(heads,body)=>`<table class="exec-table"><thead><tr>${heads.map(x=>`<th scope="col">${x}</th>`).join('')}</tr></thead><tbody>${body.map(row=>`<tr>${row.map(x=>`<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const reveal=(title,text)=>`<details class="exec-reveal"><summary>${title}</summary><p>${text}</p></details>`;
const slides=[];
function add(title,subtitle,body,section,minutes,extra='') {slides.push({title,subtitle,body,section,minutes,extra})}
const asset=(name)=>'data:image/png;base64,'+fs.readFileSync(path.join(root,'deliverables/launch-training/assets/executive-walkthrough',name)).toString('base64');
const preview=(file,alt)=>`<figure class="app-preview"><button type="button" class="preview-open" aria-label="Enlarge ${alt}"><img src="${asset(file)}" alt="${alt}"></button><figcaption>Screen capture · November 30, 2026 · Click to enlarge.</figcaption></figure>`;
const screen=(items,file,alt)=>`<div class="screen-walk"><div>${steps(items)}</div>${preview(file,alt)}</div>`;
add('Annual Scorecard','Click Annual Scorecard in the navigation.',
 screen([['Set From and Through','Choose the reporting period you want to review. The screen capture shows January 1 through November 30, 2026.'],['Open a domain card','Click its heading to see At a glance signal counts. Close the drawer to return to its KPI rows and small trend charts.'],['Open a KPI row','Click Accounts receivable under Financial Health to open its detail.']],'annual.png','Annual Scorecard with date controls, KPI search, and domain cards'),'Annual Scorecard',3);
add('Scorecard filters','Annual Scorecard / Find a KPI or domain / Filter scorecard',
 steps([['Search by name','Type a KPI or domain into Find a KPI or domain. Clear the search to restore the list.'],['Open the filter icon','Choose Reporting team, KPI scope, or Property region. Click Done.'],['Inspect the selected view','The region filter shows reported results for that region. The date range remains visible above the cards.'],['Reset filters','Restore the default view before opening a different KPI.']])+callout('Search narrows the rows shown. The domain’s overall signal is unchanged by the search.'),'Annual Scorecard',2);
add('KPI detail','Annual Scorecard / Financial Health / Accounts receivable. Use Close to return.',
 screen([['Read the value and date','Last reported identifies the observation behind the displayed figure.'],['Check the context','The drawer shows ownership, annual-goal context, and any baseline or target available for the period.'],['Scroll through the drawer','Inspect the chart and goal, then open View dated results for the exact values. Signals over this period preserves the assessment history.']],'kpi-detail.png','Accounts receivable detail with dated result, opening balance comparison, and signal history'),'KPI detail',4);
add('Results and supporting work','Inside a KPI detail drawer, inspect the chart, then scroll to the supporting records.',
 rows([['Results and supporting work','Expand this section to see dated entries, contributing departments, descriptions, and contributors.'],['How this KPI is measured','Expand the definition and measurement rules. Check whether the value is a latest observation, total, average, or rate.'],['Weekly priorities and action plans','When linked work exists, expand it to see the priority, desired result, reporting week, and action items.']])+callout('Charts follow the KPI’s configured display: trend, columns, progress against a goal, or a reported number. Hover over a plotted result for its date and value.'),'KPI detail',4);
add('Resolve missing KPI details','Annual Scorecard / a KPI marked Details needed / View details',
 table(['What the KPI shows','What to open next'],[['Result not reported / Only a baseline recorded','Record progress opens the dated result form for a reporting owner. A baseline alone is not a reported update.'],['Target not set / Target needs confirmation','An administrator can use Set target or Confirm target. Check the comparison, value, and effective reporting month.'],['Reporting setup needed','An administrator can use Complete reporting setup to define the KPI’s measurement rules.'],['Needed attention in this period','Inspect Signals over this period. Earlier difficulty stays visible even when the ending result has recovered.']])+callout('Historical targets stay fixed. Target changes use the current or a future month.'),'KPI detail',2);
add('Record progress','Annual Scorecard / KPI detail / Record progress, where available',
 steps([['Open the entry form','The selected KPI stays in context. Available fields follow its measurement rules.'],['Check the reporting date and value','Use Date observed and the appropriate value or rate inputs.'],['Add the supporting context','Use Note or Description / source as shown. Include enough context to recognize the observation later.'],['Save and inspect the result','After Save entry, return to the detail and confirm the dated result and supporting context.']])+callout('Record the observed result and its source. Action completion and measured KPI updates are separate entries.'),'KPI reporting',2);
add('Department workplans','Click Workplans, set Plan year to 2027, and select Finance.',
 screen([['Choose the department','The list narrows to that department’s objectives and tactics.'],['Find the tactic','Search Cash to parent or locate Strengthen Asset Management Strategies.'],['Expand the tactic','Click Cash to parent property strategies to see its full wording, owner, collaborators, and dates.']],'workplan.png','Finance workplan with the Cash to parent property strategies tactic expanded'),'Workplans',2);
add('A tactic’s milestones and KPI links','Workplans / Finance / Cash to parent property strategies',
 steps([['Read the supplied plan','Inspect the tactic, owner, collaborators, and annual-goal wording.'],['Scroll to the quarterly milestones','Q1 identifies properties and action plans. The remaining quarters show the supplied follow-through.'],['Open Excess cash to parent','The KPI button opens its result detail. Close that drawer to return to the tactic.'],['Open Update tactic progress, where available','The form contains Status, Progress note, and Completed quarterly milestones. Save the current status, progress, and completed milestones.']])+callout('Marking a milestone complete updates the tactic. It does not create a measured KPI result.'),'Workplans',3);
add('ELT workspaces','Click ELT and choose the month in Results through.',
 steps([['Scroll below the Q4 commitments','The quarterly theme and KPI workspaces appear beneath the shared list.'],['Open a KPI','Click a KPI row to inspect the same result history used elsewhere in Compass.'],['Add a KPI, where available','Use the workspace’s + control and select a KPI. Add to workspace can place an existing KPI in another workspace.'],['Inspect the workspace controls','Editable workspaces support renaming and organizing their KPIs. OLT uses the same pattern for personal workspaces.']])+callout('Each workspace summarizes its nested KPI signals. Open a row to inspect its trend or complete a missing result, target, or setup.'),'ELT',2);
add('Bringing it Home in Q4','ELT / Results through: a month in Q4 2026',
 screen([['Read one commitment','Inspect its goal, owner, support, and Current standing.'],['Open its linked KPI','Compare the standing note with the dated result in the KPI drawer.'],['Inspect the update controls','Edit standing changes the narrative update. Mark complete and Reopen change the commitment’s completion state.']],'q4.png','Bringing it Home in Q4 with commitment standing, completion controls, and linked KPIs'),'ELT / Q4 commitments',2);
add('OLT’s weekly workflow','Weekly Accountability / My priorities',
 rows([['Friday submission','Select the following Week beginning, enter the weekly priorities, and use Submit this week. Save draft keeps unfinished work.'],['Monday actions','Admin adds the actions agreed after the meeting beneath the relevant priority, with a responsible position and due date.'],['Progress during the week','Owners open assigned actions and update their status and progress or decision note.']])+callout('The current Friday deadline is 5:00 p.m. Eastern. Check the selected week and the deadline displayed in Compass.'),'Weekly Accountability',1);
add('Everyone’s priorities','Weekly Accountability / Everyone’s priorities',
 steps([['Select Week beginning','Use the week you want to inspect. Submitted work is shown for that week.'],['Find a person or priority','Use the search field or Department filter to narrow the board.'],['Read a submitted priority','The card shows the desired result, plan connection, due date, progress, and Support or risk.'],['Expand View action items','The priority’s assigned actions provide the next level of detail.']])+callout('Select the week being reviewed. If the board is blank, check the selected week, filters, and whether priorities have been submitted.'),'Weekly Accountability',3);
add('Action items beneath a priority','Everyone’s priorities / a submitted priority / View action items',
 table(['Field','What to record'],[['Action item','The specific action agreed beneath the priority.'],['Responsible position','The position assigned to carry out the action.'],['Due date','The agreed completion date.'],['Status','Open, In progress, Complete, Stuck, or Cancelled.'],['Progress or decision note','What changed, what was decided, and what happens next.']])+callout('The action stays attached to the priority it supports. Use the owner’s My action items view to record progress.'),'Action items',2);
add('Action progress and decision notes','Top-right bell / Needs attention / My action items',
 steps([['Find the action','Search by the action or priority title. Use Show completed items when looking for finished work.'],['Select Update progress','Choose the current Status. Stuck is available when work cannot move.'],['Enter Progress or decision note','Record the latest progress, decision, or blocker, including the next action and who will take it.'],['Save progress','Save the update, then check the action’s status and note.']])+callout('This note records the decision or update in the action’s context. The current screen does not provide a separate decision register.'),'Action items',3);
add('Reminders and assigned actions','Click the bell to open Needs attention.',
 `<div class="exec-split"><div>${steps([['Open a reminder','Use its button to reach the requested work.'],['Switch to My action items','Review assigned actions without searching through every priority.'],['Return to Reminders','Dismiss reminder closes that reminder. The action retains its own status.']])}</div><div class="demo"><div class="demo-top"><span>Needs attention</span><small>Reminders and assigned work</small></div><div class="tabbar" role="tablist" aria-label="Attention preview"><button role="tab" id="reminder-tab" aria-selected="true" aria-controls="reminder-panel">Reminders</button><button role="tab" id="action-tab" aria-selected="false" aria-controls="action-panel" tabindex="-1">My action items</button></div><div class="demo-body"><div id="reminder-panel" role="tabpanel" aria-labelledby="reminder-tab"><h3>Review this week’s action items</h3><p>Open the assigned work.</p><button id="open-actions">Open my action items</button></div><div id="action-panel" role="tabpanel" aria-labelledby="action-tab" hidden><h3>Update assigned work</h3><p>Open an action in Compass and select <strong>Update progress</strong>.</p><p>Choose its status, record the progress or decision, and save.</p></div></div></div></div>`,'Needs attention',1);
add('Submission scoreboard','Weekly Accountability / Submission scoreboard',
 `<div class="exec-split"><div><h3>The two columns</h3><p><strong>Points this year:</strong> awards and deductions for the selected year.</p><p><strong>Current points:</strong> the balance that starts at 100 and carries forward.</p><p>The selected week’s deadline and grace period appear in Compass. Edits do not earn a second weekly award.</p></div><div>${table(['Submission','Points'],[['On-time enterprise priority','+5'],['On-time department workplan priority','+3'],['On-time opt-out without priorities','0'],['Submitted during grace','−3'],['Missed after grace','−10']])}</div></div>`,'Weekly Accountability',1);
add('Following one item across the app','Use an existing priority with a linked KPI for this click-through.',
 steps([['Start in Everyone’s priorities','Open the submitted priority and its action items. Identify the linked KPI.'],['Open that KPI in Annual Scorecard','Match the reporting period, then open the KPI detail.'],['Expand Weekly priorities and action plans','Locate the linked priority where available. Compare its work status with the dated result.'],['Return to My action items','Locate the assigned action and its latest progress or decision note.']])+callout('Follow a priority with a KPI link to see its supporting work alongside the measured result.'),'Connected walkthrough',4);
add('Update several scorecards','Admin / Update scorecards — for users with Admin access',
 steps([['Choose Result or Baseline','Set Date observed or Baseline date before selecting a KPI.'],['Narrow the list','Search KPIs, then filter by Owning department or Signal. Details needed identifies missing reporting information.'],['Select a KPI','Review its current result and goal. Complete any missing target or reporting setup using the available controls.'],['Record the entry','Continue to the next KPI after saving keeps the list moving. The date and filters stay in place.']])+callout('A saved KPI result is shared across its scorecards and workspaces. Action status, tactic milestones, and Q4 completion use their own update controls.'),'KPI reporting',1);
add('Review the working records','Check the records and access behind the work being reviewed.',
 table(['Check','Visible confirmation'],[['Access','The intended user can sign in and open the required scorecard, ELT/OLT, and weekly views.'],['Reporting','A selected KPI has the expected period, chart, source result, and reporting controls. Any missing target or setup is identified.'],['Assigned work','The assigned user can find the priority and action, save progress, and reopen the updated record.'],['Support','Any missing access, unavailable control, or incorrect record has a specific issue and contact for follow-up.']]),'Operational review',1);
add('Keep the weekly cycle moving','Use Compass to prepare, follow through, and review results.',
 rows([['Before the meeting','Review submitted priorities, current KPI results, and any support needs or blockers.'],['Friday and Monday','Submit next week’s priorities. After the meeting, capture agreed actions and confirm they appear for their owners.'],['During the week','Update assigned actions and record dated KPI results. Bring unresolved decisions and support needs back to the next review.']])+callout('Use the remaining discussion to open the records the group wants to review and capture the next actions.'),'Weekly operating cycle',2);
if(slides.length!==20||slides.reduce((n,s)=>n+s.minutes,0)!==45)throw Error('Walkthrough must contain 20 slides paced for 45 minutes.');
const css=`
/* Executive walkthrough: same Compass brand, broader leadership content. */
.exec-content{font-size:22px;line-height:1.5}
.exec-content h3{font-size:25px;line-height:1.3;margin-bottom:14px}
.exec-content p+p{margin-top:16px}
.exec-content strong{font-weight:600}
.exec-columns{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:32px}
.exec-columns article{padding-top:22px;border-top:5px solid var(--hdc-sky)}
.exec-columns article:nth-child(2){border-color:var(--hdc-sunshine)}
.exec-columns article:nth-child(3){border-color:var(--hdc-brick)}
.exec-columns p{font-size:22px}
.exec-rows{display:grid;gap:0}
.exec-rows>div{display:grid;grid-template-columns:290px 1fr;gap:30px;padding:20px 0;border-bottom:1px solid var(--hdc-line)}
.exec-rows h3{margin:0}
.exec-callout{margin-top:28px;padding:18px 22px;border-left:5px solid var(--hdc-sunshine);background:var(--hdc-sand-tint);font-size:22px}
.exec-split{display:grid;grid-template-columns:1fr 1fr;gap:36px}
.exec-example{background:var(--hdc-sky-tint);padding:26px 30px}
.exec-example .kicker{font-size:14px}
.exec-lead{font-size:25px;line-height:1.45;margin:18px 0}
.exec-emphasis{background:var(--hdc-indigo);color:white;padding:32px}
.exec-emphasis p{font-size:28px;line-height:1.45}
.exec-emphasis .fine{font-size:18px;color:white}
.exec-steps{list-style:none;margin:0;padding:0;counter-reset:execstep}
.exec-steps li{counter-increment:execstep;position:relative;padding:0 0 22px 48px}
.exec-steps li:before{content:counter(execstep,decimal-leading-zero);position:absolute;left:0;top:0;font:600 21px var(--hdc-heading-font);color:var(--hdc-grass)}
.exec-steps strong{display:block;font-size:23px;margin-bottom:5px}
.exec-steps span{display:block;font-size:21px}
.exec-table{width:100%;border-collapse:collapse;font-size:20px;table-layout:fixed}
.exec-table th{text-align:left;background:var(--hdc-indigo);color:white;padding:14px 18px;font-size:17px}
.exec-table td{vertical-align:top;border-bottom:1px solid var(--hdc-line);padding:16px 18px;overflow-wrap:break-word}
.exec-table th:first-child,.exec-table td:first-child{width:27%;font-family:var(--hdc-heading-font);font-weight:600}
.exec-table tr:nth-child(even){background:var(--hdc-sky-tint)}
.exec-reveal{margin-top:22px;border-top:1px solid var(--hdc-line);padding-top:16px}
.exec-reveal summary{font-size:18px;font-weight:600;cursor:pointer}
.exec-reveal p{font-size:19px;margin-top:14px}
.example-values{display:flex;gap:50px;margin:18px 0}
.example-values span{display:block;font:600 15px var(--hdc-heading-font)}
.example-values strong{display:block;font:700 58px/1.2 var(--hdc-heading-font)}
.exec-quote{font:600 35px/1.4 var(--hdc-heading-font);margin:25px 0}
.exec-content .demo-body p{font-size:21px;margin:16px 0}
.exec-content .demo-body .fine{font-size:16px}
.slide-head>div{min-width:0}
.screen-walk{display:grid;grid-template-columns:410px minmax(0,1fr);gap:28px;align-items:start}
.app-preview{margin:0;min-width:0}
.preview-open{display:block;padding:0;border:0;border-radius:0;background:transparent;cursor:zoom-in;max-width:100%}
.preview-dialog{max-width:96vw;max-height:96vh;border:0;border-radius:8px;padding:16px;background:white;color:var(--hdc-indigo)}
.preview-dialog::backdrop{background:#072c5ed9}
.preview-dialog form{display:flex;justify-content:flex-end;margin-bottom:10px}
.preview-dialog img{display:block;max-width:90vw;max-height:82vh;object-fit:contain;margin:auto}
@media print{.preview-dialog{display:none!important}}
.app-preview img{display:block;max-width:100%;width:auto;height:465px;object-fit:contain;object-position:top left;border:1px solid var(--hdc-line);background:var(--hdc-canvas)}
.app-preview figcaption{font:400 12px/1.5 var(--hdc-heading-font);color:var(--hdc-muted);margin-top:8px}
.screen-walk .exec-steps strong{font-size:22px}
.screen-walk .exec-steps span{font-size:20px}
@media(max-width:900px){.screen-walk{grid-template-columns:1fr}.app-preview img{width:100%;height:auto;max-height:650px}}
@media print{.screen-walk{grid-template-columns:35% minmax(0,1fr);gap:20px}.app-preview img{width:auto;height:112mm;max-width:100%}.screen-walk .exec-steps strong{font-size:18px}.screen-walk .exec-steps span{font-size:16px}.app-preview figcaption{font-size:10px}}

body{overflow-anchor:none}
.slide h1:focus,.slide h2:focus{outline:none}
.exec-split .exec-table th:first-child,.exec-split .exec-table td:first-child{width:78%}
.cover .sub{max-width:1000px;font-size:29px}
.cover h1{max-width:1100px}
.cover-purpose{max-width:780px;font-size:24px;color:white;margin-top:24px}
@media(max-width:900px){.exec-columns{gap:20px}.exec-content{font-size:19px}.exec-columns p{font-size:19px}.exec-content h3{font-size:23px}.exec-rows>div{grid-template-columns:210px 1fr}.exec-table{font-size:17px}.exec-split{grid-template-columns:1fr}.exec-callout{font-size:20px}}
@media(max-width:620px){.exec-columns,.exec-rows>div{grid-template-columns:1fr}.exec-rows>div{gap:8px}.exec-table{font-size:15px}.exec-table th{font-size:13px;padding:10px 7px}.exec-table td{padding:12px 7px}.exec-table th:first-child,.exec-table td:first-child{width:29%}.exec-steps strong{font-size:21px}.exec-steps span{font-size:19px}.exec-example{padding:22px}.exec-lead{font-size:22px}.example-values{gap:26px}.example-values strong{font-size:48px}.cover .sub{font-size:24px}.cover-purpose{font-size:20px}}
@media print{.exec-content{font-size:17px}.exec-content h3{font-size:21px}.exec-columns{grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}.exec-columns p{font-size:17px}.exec-split{grid-template-columns:1fr 1fr;gap:22px}.exec-table{font-size:15px}.exec-table th{font-size:13px;padding:10px 12px}.exec-table td{padding:12px}.exec-rows>div{grid-template-columns:210px 1fr;padding:15px 0;gap:20px}.exec-callout{font-size:17px;padding:13px 17px;margin-top:19px}.exec-steps li{padding-bottom:17px}.exec-steps strong{font-size:19px}.exec-steps span{font-size:17px}.exec-example{padding:20px}.exec-lead{font-size:20px}.exec-content .demo-body p{font-size:17px}.exec-emphasis p{font-size:23px}.exec-reveal p{font-size:16px}.cover-purpose{font-size:21px}.exec-quote{font-size:28px}.example-values strong{font-size:48px}}
`;
const markup=slides.map((s,i)=>s.extra==='cover'?`<section class="slide cover" aria-labelledby="s${i+1}"><div class="cover-brand"><img src="${reverse}" alt=""><div>Compass<small>HDC MIDATLANTIC</small></div></div><div><h1 id="s${i+1}" tabindex="-1">${s.title}</h1><p class="sub">${s.subtitle}</p>${s.body}</div><div class="cover-bottom"><span>ELT executive walkthrough</span><span>December 7, 2026</span></div></section>`:`<section class="slide" aria-labelledby="s${i+1}"><header class="slide-head"><div><h2 id="s${i+1}" tabindex="-1">${s.title}</h2><p class="sub">${s.subtitle}</p></div><img class="brand-mini" src="${primary}" alt="Compass"></header><div class="content exec-content">${s.body}</div><footer class="foot"><span>${s.section}</span><span>${i+1} / ${slides.length}</span></footer></section>`).join('\n');
const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Compass | Executive walkthrough</title><meta name="description" content="An ELT walkthrough of Compass scorecards, action items, decision notes, operating records, and weekly follow-through."><style>${style}\n${css}</style></head><body><noscript>JavaScript is off. All slides are shown below.</noscript><div class="shell"><header class="toolbar" aria-label="Presentation tools"><strong>Compass · Executive walkthrough</strong><button id="overview" aria-pressed="false">All slides</button><button id="fullscreen" aria-pressed="false">Full screen</button></header><main id="deck">${markup}</main><nav class="nav-footer" aria-label="Slide navigation"><button id="previous">Previous</button><button id="next">Next</button><label for="slide-select">Jump to</label><select id="slide-select"></select><span class="count" id="slide-count" aria-live="polite"></span></nav><div class="progress" aria-hidden="true"><span id="progress-bar"></span></div><p class="status-text" id="help">Arrow keys or Space navigate · F: full screen</p></div><dialog class="preview-dialog" id="preview-dialog" aria-label="App screen preview"><form method="dialog"><button>Close preview</button></form><img id="preview-image" alt=""></dialog><script>
${controller}
const previewDialog=document.getElementById('preview-dialog');
document.querySelectorAll('.preview-open').forEach(button=>button.addEventListener('click',()=>{const source=button.querySelector('img'),target=document.getElementById('preview-image');target.src=source.src;target.alt=source.alt;previewDialog.showModal()}));
</script></body></html>`;
const target=path.join(root,'deliverables/launch-training/compass-executive-walkthrough.html');
fs.writeFileSync(target,html);
console.log(JSON.stringify({file:target,slides:slides.length,plannedMinutes:slides.reduce((n,s)=>n+s.minutes,0),bytes:Buffer.byteLength(html)}));

