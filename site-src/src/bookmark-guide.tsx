import {useEffect, useRef, useState, type ReactNode} from 'react';
import {ArrowLeft, ArrowUpLeft, ArrowUpRight, Bookmark, BookmarkPlus, ChevronDown, EllipsisVertical, MousePointer2, RotateCw} from 'lucide-react';

function ChromeSketch({step, children}: {step: 'show' | 'drag' | 'report'; children?: ReactNode}) {
  const report = step === 'report';
  return <div className={'chrome-sketch chrome-sketch--'+step} aria-hidden="true">
    <div className="chrome-tab"><span />{report?'学校学生端':'阅读错题本'}</div>
    <div className="chrome-address"><ArrowLeft size={10}/><RotateCw size={9}/><span>{report?'学校学生端 / 成绩报告':'limcrence.github.io'}</span><EllipsisVertical size={10}/></div>
    <div className="chrome-bookmarks">
      {report?<span className="chrome-bookmark-label"><Bookmark size={9}/>采集雅思阅读报告</span>:<span className="chrome-drop">书签栏</span>}
    </div>
    <div className="chrome-content">{children}</div>
  </div>;
}

export default function BookmarkGuide({href}: {href: string}) {
  const link = useRef<HTMLAnchorElement>(null);
  const [hint, setHint] = useState(false);
  useEffect(()=>{link.current?.setAttribute('href',href);},[href]);
  return <section className="bookmark-guide" aria-labelledby="bookmark-title">
    <h2 id="bookmark-title">从学校成绩页导入</h2>
    <ol className="guide-steps">
      <li>
        <ChromeSketch step="show"><span className="chrome-line"/><span className="chrome-line short"/><ArrowUpLeft className="chrome-show-arrow" size={16}/></ChromeSketch>
        <div className="guide-copy">
          <h3>显示书签栏</h3>
          <p>用电脑打开 Chrome，按 <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>B</kbd>。Mac 用 <kbd>⌘</kbd> 代替 Ctrl。</p>
        </div>
      </li>
      <li>
        <ChromeSketch step="drag"><span className="chrome-drag-pill"><Bookmark size={9}/>采集雅思阅读报告</span><ArrowUpRight className="chrome-drag-arrow" size={20}/><MousePointer2 className="chrome-drag-pointer" size={15} fill="white"/></ChromeSketch>
        <div className="guide-copy">
          <h3>把书签拖上去</h3>
          <p>按住下面的链接，拖到浏览器顶部的书签栏再松手。</p>
          <a ref={link} className="bookmark" draggable onClick={e=>{e.preventDefault();setHint(true);}} onDragStart={()=>setHint(false)}><BookmarkPlus size={15}/>采集雅思阅读报告</a>
          {hint&&<p className="guide-hint" role="status">请按住链接拖到书签栏。</p>}
        </div>
      </li>
      <li>
        <ChromeSketch step="report"><span className="chrome-report-title">成绩报告</span><span className="chrome-line"/><span className="chrome-line short"/><MousePointer2 className="chrome-report-pointer" size={17} fill="white"/></ChromeSketch>
        <div className="guide-copy">
          <h3>在成绩报告里点书签</h3>
          <p>登录学校学生端，打开一份已批阅的阅读报告。点书签栏里的「采集雅思阅读报告」，再按弹窗提示导入。</p>
        </div>
      </li>
    </ol>
    <details className="guide-help">
      <summary>书签没有反应？<ChevronDown size={15}/></summary>
      <p>确认当前是学校的成绩报告页。若地址栏右侧提示弹窗被拦截，选择允许弹窗，再点一次书签。</p>
    </details>
  </section>;
}
