
/* Phase 3-9 SPA shell */
bootSpaShell();
function reflectConnection(){
  const target=document.getElementById('network-status');
  if(target)target.textContent=navigator.onLine?'متصل':'آفلاین';
}
window.addEventListener('online',reflectConnection);
window.addEventListener('offline',reflectConnection);
