import {pages} from './account';
import type {Article,Exercise,Library,Question} from './types';
type Attempt={report_id:number;question_id:number;version:number;answer:string[];status:string;score:number;imported_at:string};
export async function loadLibrary(owner:string,onPartLoaded:()=>void){
  const load=async <T>(path:string)=>{
    const rows=await pages<T>(path,owner);
    onPartLoaded();
    return rows;
  };
  const [attempts,bank,articles]=await Promise.all([
    load<Attempt>('reading_answers?select=report_id,question_id,version,answer,status,score,imported_at&order=report_id,question_id'),
    load<{question_id:number;version:number;content:Question}>('reading_questions?select=question_id,version,content&order=question_id,version'),
    load<{content:Article}>('reading_articles?select=content&order=id')
  ]);
  const byId=new Map(bank.map(q=>[q.question_id+'@'+q.version,q.content]));
  const questions:Question[]=[],exercises=new Map<string,Exercise>();
  for(const row of attempts){
    const content=byId.get(row.question_id+'@'+row.version);
    if(!content)continue;
    const exercise_id=row.report_id+'-'+content.article_id;
    const date=row.imported_at.slice(0,10);
    const q:Question={...content,id:row.report_id+'-'+row.question_id,exercise_id,date,student_answer_raw:row.answer,
      student_answer:row.answer.map(a=>content.options[a]?a+' '+content.options[a]:a).join('；'),status:row.status,score:row.score,report_url:'',image_urls:content.image_urls||[]};
    questions.push(q);
    const exercise=exercises.get(exercise_id)||{id:exercise_id,source_type:q.source_type,source_name:q.source_name,assignment_group:q.assignment_group,
      passage_code:q.passage_code,title:q.passage_title,article_id:q.article_id,date,website_score:0,website_total:0,wrong_rows:0,unanswered_rows:0};
    exercise.website_score+=q.score;exercise.website_total+=q.points;
    if(['答错','部分正确'].includes(q.status))exercise.wrong_rows++;
    if(q.status==='未作答')exercise.unanswered_rows++;
    exercises.set(exercise_id,exercise);
  }
  questions.sort((a,b)=>a.exercise_id.localeCompare(b.exercise_id)||parseInt(a.question_number)-parseInt(b.question_number));
  const library:Library={checked_at:new Date().toISOString(),articles:articles.map(a=>a.content),questions,exercises:[...exercises.values()]};
  return {library,unmatched:attempts.length-questions.length};
}
