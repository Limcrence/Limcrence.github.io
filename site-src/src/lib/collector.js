// Serialized together into the installed bookmark.
export function readSections(sections, report, allowEmpty = false, selected = null) {
  if (!Array.isArray(sections)) throw Error('学校报告结构已变，请重新打开已批阅的阅读报告。');
  const rows = [];
  const seen = new Set();
  const verified = new Set();
  for (const section of sections.filter(s => s.courseType === 'READING')) {
    for (const passage of section.stuAnswers) {
      if (selected && !selected.has(passage.questionId)) continue;
      if (passage.reviewState === 'UN_REVIEWED') continue;
      if (passage.reviewState !== 'REVIEWED') throw Error('这份阅读报告尚未批阅完成。');
      verified.add(passage.questionId);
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
  if (selected && verified.size !== selected.size) throw Error('作业列表和成绩报告不一致，请刷新学校页面后重试。');
  if (!rows.length && allowEmpty && !selected) return null;
  if (!rows.length || rows.length > 1000) throw Error('这份报告无法导入，请打开报告核对后重试。');
  return {report,rows};
}

export async function discoverReports(request) {
  const schools = await request('/api/user/listSchool');
  const school = Array.isArray(schools) && schools.find(s => Number(s.id ?? s.schoolId) === 12);
  if (!school) throw Error('请先登录清澜山学校学生端。');
  const filters = {facultyId:12,subjectId:45,schoolId:Number(school.id ?? school.schoolId),pageSize:100};
  async function list(path, key) {
    const entries = new Map();
    let total;
    for (let index = 1;; index++) {
      const page = await request(path,{...filters,pageIndex:index});
      total ??= page?.total;
      if (page?.page !== index || page.total !== total || !Array.isArray(page.list) || !Number.isSafeInteger(total) || typeof page.next !== 'boolean')
        throw Error('学校列表在读取时有变化，请刷新后重试。');
      for (const entry of page.list) {
        const id = `${entry.stuArchId}/${entry[key]}`;
        if (entries.has(id)) throw Error('学校列表重复返回记录，请刷新后重试。');
        entries.set(id,entry);
      }
      if (!page.next && entries.size === total) return entries.values();
      if (!page.next || !page.list.length || index >= page.totalPages || entries.size >= total)
        throw Error('学校列表未读完，请刷新后重试。');
    }
  }
  const targets = new Map();
  function add(test, archive, passages) {
    const report = Number(test), student = Number(archive);
    if (![report,student].every(n=>Number.isSafeInteger(n)&&n>0)) throw Error('学校列表缺少报告编号，请刷新后重试。');
    const earlier = targets.get(report);
    if (earlier && earlier.student !== student) throw Error('学校列表含有编号相同的多份报告，请分别打开这几份报告导入。');
    if (!earlier || !passages) targets.set(report,{report,student,passages});
    else if (earlier.passages) for (const passage of passages) earlier.passages.add(passage);
  }
  for (const exam of await list('/api/test/pageList','testId')) {
    if (exam.reviewState === 'REVIEWED') add(exam.testId,exam.stuArchId,null);
  }
  for (const task of await list('/api/assignment/pageList','assignmentId')) {
    const records = await request('/api/assignment/review/sub/listWithSection',{
      facultyId:filters.facultyId,assignmentId:task.assignmentId,stuArchId:task.stuArchId
    });
    if (!Array.isArray(records)) throw Error('学校作业列表格式有变化，请刷新后重试。');
    for (const record of records) {
      const passages = record.sectionList.flatMap(section=>section.questionList)
        .filter(p=>p.type.startsWith('IELTS_READING') && p.state==='ANSWERED' && p.reviewState==='REVIEWED')
        .map(p=>p.id);
      if (passages.length) add(record.testId,record.studentArchiveId,new Set(passages));
    }
  }
  return [...targets.values()];
}

export async function collect(settings, parse, discover) {
  let portal;
  let cleanup = () => {};
  try {
    const url = new URL(location.href);
    if (url.origin !== 'https://tsinglantssa-stu.1course.cn') throw Error('请登录学校学生端，再点击书签。');
    const single = url.pathname === '/report/score_report';
    const report = Number(url.searchParams.get('testId'));
    const student = Number(url.searchParams.get('studentId'));
    if (single && ![report,student].every(x => Number.isSafeInteger(x) && x > 0)) throw Error('当前报告无法读取，请回到学校首页后再点书签。');
    if (!confirm(single?'读取这份阅读成绩报告？':'读取作业和考试中已批阅的雅思阅读报告？')) return;
    // Open during the user gesture. Never transfer school cookies or Supabase sessions.
    const app = new URL(settings.page);
    portal = window.open(app.href, '_blank');
    if (!portal) throw Error('请允许打开复习窗口，然后重试。');
    let ready = false, busy = false;
    const reports = new Map();
    const send = (message) => portal.postMessage(message, app.origin);
    function preview() {
      if (ready && reports.size) {
        const items = [...reports.values()].map(({summary})=>summary);
        send({type:'reading-preview',...items[0],reports:items});
      }
    }
    async function receive(event) {
      if (event.source !== portal || event.origin !== app.origin) return;
      if (event.data?.type === 'reading-ready') {ready=true;preview();return;}
      if (event.data?.type === 'reading-finished') {cleanup();return;}
      const stage=event.data?.type==='reading-stage';
      const item = reports.get(event.data?.hash);
      if ((!stage && event.data?.type !== 'reading-permit') || !item || busy) return;
      const {summary:{hash},body} = item;
      busy=true;
      try {
        const result=await fetch(settings.url+'/rest/v1/rpc/'+(stage?'reading_stage':'reading_import'),{
          method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
          headers:{apikey:settings.anon,'Content-Type':'application/json'},
          body:JSON.stringify(stage?{claim_hash:event.data.claimHash,body}:{pass:event.data.pass,body}),signal:AbortSignal.timeout(30000)
        });
        if (!result.ok) throw Error('写入失败，请重新授权导入。');
        const count=await result.json();
        busy=false;
        send({type:stage?'reading-staged':'reading-done',hash,count});
      } catch(e) {
        busy=false;send({type:'reading-error',hash,message:'这批报告还没导完。已导入的记录会保留，可以重试。'});
      }
    }
    const timer=setTimeout(()=>{send({type:'reading-error',message:'采集窗口已过期，请再次点击书签。'});cleanup();},900000);
    cleanup=()=>{clearTimeout(timer);window.removeEventListener('message',receive);reports.clear();};
    window.addEventListener('message',receive);
    async function request(path, data) {
      if (!single && data) await new Promise(resolve=>setTimeout(resolve,150));
      const response=await fetch(path,{method:data?'POST':'GET',mode:'same-origin',credentials:'same-origin',redirect:'error',
        headers:{'Content-Type':'application/json'},body:data&&JSON.stringify(data),signal:AbortSignal.timeout(30000)});
      if (!response.ok) throw Error('学校页面暂时无法读取，请确认已登录后重试。');
      const result=await response.json().catch(()=>null);
      if (!result) throw Error('学校页面暂时无法读取，请确认已登录后重试。');
      if (Number(result.errorCode || 0)!==0 || !Object.hasOwn(result,'data')) throw Error('学校页面暂时无法读取，请确认已登录后重试。');
      return result.data;
    }
    const targets=single?[{report,student,passages:null}]:await discover(request);
    const batch=[];
    for (const target of targets) {
      const sections=await request('/api/test/review/detail',{testId:target.report,stuArchId:target.student});
      const doc=parse(sections,target.report,!single,target.passages);
      if (doc) {
        const body=JSON.stringify(doc);
        const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body))),b=>b.toString(16).padStart(2,'0')).join('');
        batch.push([hash,{body,summary:{hash,report:target.report,count:doc.rows.length}}]);
      }
    }
    if (!batch.length) throw Error('没有找到已批阅的雅思阅读报告。');
    for (const [hash,item] of batch) reports.set(hash,item);
    preview();
  } catch(e) {
    cleanup();
    const message=e instanceof Error&&!(e instanceof TypeError)?e.message:'读取中断，请刷新学校页面后重试。';
    if (portal) portal.postMessage({type:'reading-error',message},new URL(settings.page).origin);
    alert(message);
  }
}
