// Standalone fixture. Export ChatView and insert one optional message slot in memory;
// never edit the application module or replace the editor, picker, or message renderer.
const fs=require('node:fs'),path=require('node:path');
const dir=__dirname,root=path.resolve(dir,'../../..'),out=path.join(dir,'native-assets');
function once(s,a,b){if(s.split(a).length!==2)throw Error('ChatView changed: '+a);return s.replace(a,b)}
async function build(){fs.mkdirSync(out,{recursive:true});const page=path.join(root,'app/fusion/page.tsx');await require('esbuild').build({absWorkingDir:root,entryPoints:[path.join(dir,'native.jsx')],outfile:path.join(out,'chat.js'),bundle:true,minify:true,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},loader:{'.woff2':'file','.woff':'file','.ttf':'file'},plugins:[{name:'preview-slot',setup(b){b.onLoad({filter:/app\/fusion\/page\.tsx$/},()=>{let s=fs.readFileSync(page,'utf8');s=once(s,'function ChatView({','export function ChatView({\n  previewTasks,');// Reuse the native disclosure, transcript and divider. Child sessions are a
// section inside that disclosure, not a second widget after the process.
s=once(s,'const processCollapsible = terminal || finalOutputStarted;',`const childRows = message.previewRow?.rows || [];
                  const hasChildren = childRows.length > 0;
                  const processCollapsible = terminal || finalOutputStarted || hasChildren;`);
s=once(s,'expandedActivity[messageKey] ?? !processCollapsible;',`expandedActivity[messageKey] ?? (hasChildren ? !terminal : !processCollapsible);`);
s=once(s,'                                <ChevronRight aria-hidden="true" />\n                              </button>\n                            ) : (',`                                {hasChildren && !activityExpanded && <span className="child-summary">· {childRows.length} 个子会话 · {childRows.some(r=>r.state==='live') ? childRows.filter(r=>r.state==='live').length + ' 个处理中' : '全部完成'}</span>}
                                <ChevronRight aria-hidden="true" />
                              </button>
                            ) : (`);
s=once(s,'                                ) : visibleProcessItems.length ? (',`                                ) : hasChildren ? (
                                  <>
                                    {processActivityItems.length > 0 && <ProcessTranscript items={processActivityItems} live={!terminal} />}
                                    {previewTasks?.(message)}
                                  </>
                                ) : visibleProcessItems.length ? (`);
return{contents:s,loader:'tsx',resolveDir:path.dirname(page)}})}}]});
const input=path.join(root,'app/globals.css');const css=await require('postcss')([require('@tailwindcss/postcss')({base:root,optimize:true})]).process(fs.readFileSync(input,'utf8'),{from:input});fs.writeFileSync(path.join(out,'globals.css'),css.css);
const compiled=path.join(root,'.next/static/css');const fontCSS=fs.readdirSync(compiled).map(n=>fs.readFileSync(path.join(compiled,n),'utf8')).find(s=>s.startsWith('@font-face')&&s.includes('Geist Mono'));if(fontCSS){const rewritten=fontCSS.replace(/(?:\.\.|\/_next\/static)\/media\/([\w.\-]+\.woff2)/g,(_,n)=>{fs.copyFileSync(path.join(root,'.next/static/media',n),path.join(out,n));return './'+n});fs.writeFileSync(path.join(out,'fonts.css'),rewritten)}
}
build().catch(e=>{console.error(e);process.exitCode=1});
