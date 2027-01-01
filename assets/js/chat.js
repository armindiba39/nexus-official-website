const form=document.getElementById('chatForm');
const input=document.getElementById('messageInput');
const messagesEl=document.getElementById('messages');
const welcome=document.getElementById('welcome');
const chatArea=document.getElementById('chatArea');
const sidebar=document.getElementById('sidebar');
const sendButton=document.getElementById('sendButton');
const statusEl=document.getElementById('engineStatus');

const MODEL_ID='onnx-community/Qwen2.5-0.5B-Instruct';
const SYSTEM_PROMPT='تو SOFIA، دستیار هوشمند NEXUS هستی. به زبان کاربر، طبیعی، دقیق و مفید پاسخ بده. اگر مطمئن نیستی، صادقانه بگو. ادعای آگاهی یا احساس انسانی نکن.';
let generator=null;
let loadingPromise=null;
let busy=false;
let downloadApproved=false;
const history=[{role:'system',content:SYSTEM_PROMPT}];

function setStatus(text){statusEl.textContent=text;}
function addMessage(role,text=''){
 const row=document.createElement('div');
 row.className='message '+role;
 const avatar=document.createElement('div');
 avatar.className='avatar';
 avatar.textContent=role==='user'?'ش':'S';
 const bubble=document.createElement('div');
 bubble.className='bubble';
 bubble.textContent=text;
 row.append(avatar,bubble);
 messagesEl.append(row);
 chatArea.scrollTop=chatArea.scrollHeight;
 return bubble;
}
function setBusy(value){
 busy=value;
 sendButton.disabled=value;
 input.disabled=value;
 sendButton.textContent=value?'…':'↑';
}
async function loadModel(){
 if(generator)return generator;
 if(loadingPromise)return loadingPromise;
 loadingPromise=(async()=>{
  const {pipeline}=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0');
  const device=navigator.gpu?'webgpu':'wasm';
  setStatus(device==='webgpu'?'در حال آماده‌سازی مدل محلی روی GPU… دانلود اولیه ممکن است زمان ببرد.':'WebGPU در این مرورگر در دسترس نیست؛ مدل با پردازنده اجرا می‌شود. در حال دانلود و آماده‌سازی…');
  generator=await pipeline('text-generation',MODEL_ID,{
   device,
   dtype:'q4',
   progress_callback:(progress)=>{
    if(progress.status==='progress'&&Number.isFinite(progress.progress)){
     setStatus('دریافت مدل روی دستگاه شما: '+Math.round(progress.progress)+'٪');
    }else if(progress.status==='initiate'){
     setStatus('در حال دریافت فایل مدل: '+(progress.file||''));
    }
   }
  });
  setStatus('مدل محلی آماده است · '+(device==='webgpu'?'GPU':'CPU'));
  return generator;
 })();
 try{return await loadingPromise;}
 catch(error){generator=null;loadingPromise=null;throw error;}
}
async function sendMessage(){
 const value=input.value.trim();
 if(!value||busy)return;
 if(!downloadApproved&&!generator){
  const accepted=window.confirm('برای اجرای SOFIA باید مدل Qwen2.5 حدوداً چندصد مگابایتی از Hugging Face دانلود شود و در حافظهٔ مرورگر ذخیره گردد. پردازش پیام‌ها روی دستگاه خودت انجام می‌شود و متن گفتگو به سرور NEXUS ارسال نمی‌شود. ادامه می‌دهی؟');
  if(!accepted)return;
  downloadApproved=true;
 }
 welcome.hidden=true;
 addMessage('user',value);
 input.value='';
 input.style.height='auto';
 const replyBubble=addMessage('assistant','');
 setBusy(true);
 try{
  const model=await loadModel();
  history.push({role:'user',content:value});
  const context=[history[0],...history.slice(-8)];
  let rendered='';
  const streamer=new (await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0')).TextStreamer(model.tokenizer,{
   skip_prompt:true,
   skip_special_tokens:true,
   callback_function:(token)=>{
    rendered+=token;
    replyBubble.textContent=rendered;
    chatArea.scrollTop=chatArea.scrollHeight;
   }
  });
  setStatus('SOFIA در حال پاسخ‌گویی روی دستگاه شماست…');
  await model(context,{
   max_new_tokens:256,
   do_sample:true,
   temperature:0.7,
   top_p:0.9,
   streamer
  });
  const clean=rendered.trim();
  history.push({role:'assistant',content:clean||'پاسخی تولید نشد.'});
  if(!clean)replyBubble.textContent='پاسخی تولید نشد؛ دوباره امتحان کن.';
  setStatus('مدل محلی آماده است · گفتگو روی دستگاه انجام می‌شود');
 }catch(error){
  console.error(error);
  replyBubble.textContent='اجرای مدل با خطا روبه‌رو شد: '+(error?.message||String(error))+'\n\nاگر مرورگر یا دستگاه از اجرای مدل پشتیبانی نکند، با یک مرورگر به‌روز یا دستگاه قوی‌تر امتحان کن.';
  setStatus('خطا در بارگذاری یا اجرای مدل · جزئیات در پیام نمایش داده شد');
 }finally{
  setBusy(false);
  input.focus();
 }
}
form.addEventListener('submit',event=>{event.preventDefault();sendMessage();});
input.addEventListener('input',()=>{input.style.height='auto';input.style.height=Math.min(input.scrollHeight,150)+'px';});
document.querySelectorAll('.suggestion').forEach(button=>button.addEventListener('click',()=>{input.value=button.textContent;input.focus();}));
document.getElementById('newChat').addEventListener('click',()=>{
 messagesEl.replaceChildren();
 history.splice(1);
 welcome.hidden=false;
 input.value='';
 sidebar.classList.remove('open');
 setStatus(generator?'مدل محلی آماده است · گفتگوی جدید':'مدل هنوز بارگذاری نشده است');
});
document.getElementById('menuButton').addEventListener('click',()=>sidebar.classList.toggle('open'));
document.addEventListener('click',event=>{
 if(window.innerWidth<=760&&sidebar.classList.contains('open')&&!sidebar.contains(event.target)&&!event.target.closest('#menuButton'))sidebar.classList.remove('open');
});
