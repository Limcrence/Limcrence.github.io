// Serialized into a bookmark. Both functions must be independent of module scope.
export function readSections(sections, report) {
  if (!Array.isArray(sections)) throw Error('学校报告结构已变，请重新打开已批阅的阅读报告。');
  const rows = [];
  const seen = new Set();
  for (const section of sections.filter(s => s.courseType === 'READING')) {
    for (const passage of section.stuAnswers) {
      if (passage.reviewState === 'UN_REVIEWED') continue;
      if (passage.reviewState !== 'REVIEWED') throw Error('这份阅读报告尚未批阅完成。');
      for (const group of passage.childNodeList) {
        for (const q of group.childNodeList?.length ? group.childNodeList : [group]) {
          if (!Number.isSafeInteger(q.questionId) || !Number.isSafeInteger(q.questionVersion) ||
              Number(q.testId) !== report || seen.has(q.questionId)) throw Error('题号、版本或报告结构已变。');
          seen.add(q.questionId);
          const parsed = typeof q.answer === 'string' && q.answer ? JSON.parse(q.answer) : q.answer;
          if (parsed && (!parsed.answers || typeof parsed.answers !== 'object')) throw Error('无法识别作答格式。');
          const answer = Object.values(parsed?.answers || {}).flat().map(String);
          const status = !answer.some(x => x.trim()) ? '未作答' :
            ({CORRECT:'正确',PARTIALLY_CORRECT:'部分正确',INCORRECT:'答错'})[q.correctResult];
          if (!status || !Number.isFinite(Number(q.score ?? 0))) throw Error('无法识别判分结果。');
          rows.push({id:q.questionId,v:q.questionVersion,answer,status,score:Number(q.score || 0)});
        }
      }
    }
  }
  if (!rows.length || rows.length > 1000) throw Error('未找到可导入的阅读题，或报告结构已变。');
  return {report,rows};
}

export async function collect(settings, parse) {
  let portal;
  let cleanup = () => {};
  try {
    const url = new URL(location.href);
    if (url.origin !== 'https://tsinglantssa-stu.1course.cn' || url.pathname !== '/report/score_report')
      throw Error('请打开学校学生端已批阅的阅读成绩报告，再点击书签。');
    const report = Number(url.searchParams.get('testId'));
    const student = Number(url.searchParams.get('studentId'));
    if (![report,student].every(x => Number.isSafeInteger(x) && x > 0)) throw Error('当前报告网址缺少必要字段。');
    if (!confirm('读取这份阅读成绩报告？')) return;
    // Open during the user gesture. Never transfer school cookies or Supabase sessions.
    const app = new URL(settings.page);
    portal = window.open(app.href, 'reading-report-import');
    if (!portal) throw Error('请允许打开复习窗口，然后重试。');
    let ready = false, body = '', hash = '', busy = false;
    const send = (message) => portal.postMessage(message, app.origin);
    function preview() {
      if (ready && body) send({type:'reading-preview',hash,report,count:JSON.parse(body).rows.length});
    }
    async function receive(event) {
      if (event.source !== portal || event.origin !== app.origin) return;
      if (event.data?.type === 'reading-ready') {ready=true;preview();return;}
      const stage=event.data?.type==='reading-stage';
      if ((!stage && event.data?.type !== 'reading-permit') || event.data.hash !== hash || !body || busy) return;
      busy=true;
      try {
        const result=await fetch(settings.url+'/rest/v1/rpc/'+(stage?'reading_stage':'reading_import'),{
          method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
          headers:{apikey:settings.anon,'Content-Type':'application/json'},
          body:JSON.stringify(stage?{claim_hash:event.data.claimHash,body}:{pass:event.data.pass,body}),signal:AbortSignal.timeout(30000)
        });
        if (!result.ok) throw Error('写入失败，请重新授权导入。');
        const count=await result.json();
        send({type:stage?'reading-staged':'reading-done',hash,count});cleanup();
      } catch(e) {
        busy=false;send({type:'reading-error',message:'报告暂时无法导入。请确认网络已连接，再试一次。'});
      }
    }
    const timer=setTimeout(()=>{send({type:'reading-error',message:'采集窗口已过期，请再次点击书签。'});cleanup();},900000);
    cleanup=()=>{clearTimeout(timer);window.removeEventListener('message',receive);body='';};
    window.addEventListener('message',receive);
    const response=await fetch('/api/test/review/detail',{method:'POST',mode:'same-origin',credentials:'same-origin',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({testId:report,stuArchId:student}),signal:AbortSignal.timeout(30000)});
    if (!response.ok) throw Error('学校未返回报告，请确认登录状态。');
    const data=await response.json();
    if (Number(data.errorCode || 0)!==0) throw Error('学校未允许读取当前报告。');
    const doc=parse(data.data,report);
    body=JSON.stringify(doc);
    hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body))),b=>b.toString(16).padStart(2,'0')).join('');
    preview();
  } catch(e) {
    cleanup();
    const message=e instanceof Error?e.message:'读取失败';
    if (portal) portal.postMessage({type:'reading-error',message},new URL(settings.page).origin);
    alert(message);
  }
}
