// Run before the module graph loads. Never read session or study data here.
{
 const step=location.pathname.split('/').findLast(Boolean);
 const query=new URLSearchParams(location.search);
 const ia=step==='results'&&(query.has('candidate')||query.has('ia'));
 const names={results:'Results',content:'Study content',rules:'Instructions',preview:'Preview',publish:'Publish',basics:'Basics',new:'New study','sign-in':'Sign in'};
 const shell=document.getElementById('route-loading');
 shell.hidden=ia;
 document.getElementById('ia-route-loading').hidden=!ia;
 shell.dataset.screen=step||'studies';
 shell.toggleAttribute('data-tree-shell',step==='results'&&!ia&&query.get('view')!=='raw'&&query.get('presentation')!=='matrix'&&!query.has('task'));
 shell.querySelector('h1').textContent=Object.hasOwn(names,step)?names[step]:'Studies';
 if(shell.dataset.treeShell!==undefined){
  const font='400 36px "Source Serif 4"',text='ResultsTwiggle',fonts=document.fonts;
  if(fonts&&!fonts.check(font,text)){
   const root=document.documentElement;
   root.dataset.treeFontPending='';
   // A broken font request must not trap the route or swap its type after paint.
   const settle=loaded=>{
    if(root.dataset.treeFontPending===undefined)return;
    root.toggleAttribute('data-tree-font-fallback',!loaded);
    delete root.dataset.treeFontPending;
   };
   const deadline=setTimeout(()=>settle(false),2500);
   async function loadHeadingFont(){
    try{await fonts.load(font,text);settle(true);}
    catch{settle(false);}
    finally{clearTimeout(deadline);}
   }
   queueMicrotask(()=>{void loadHeadingFont();});
  }
 }
}
