'use client';

import { useMemo, useState } from 'react';

type GuidePrompt = {
  id: string;
  title: string;
  intent: string;
  prompt: string;
};

type GuideWorkflow = {
  step: string;
  title: string;
  body: string;
  action: string;
};

interface UserGuidePanelProps {
  hasProject: boolean;
  onNavigateToProjects: () => void;
  onNavigateToAgent: () => void;
  onNavigateToVolumes: () => void;
  onNavigateToGenerate: () => void;
  onNavigateToLlmConfig: () => void;
}

const guidePrompts: GuidePrompt[] = [
  {
    id: 'outline-volume',
    title: '让 Agent 写卷纲和章节细纲',
    intent: '适合从一个想法扩成可写正文的结构。',
    prompt: '请为当前项目规划第 1 卷，目标 20 章。先生成卷纲和逐章细纲预览，每章需要包含章节目标、主要冲突、关键场景链、角色变化、伏笔埋设或回收、结尾钩子。不要直接写入，先给我可审批计划。',
  },
  {
    id: 'write-chapter',
    title: '让 Agent 写某一章正文',
    intent: '适合已经有章节细纲，想生成完整正文。',
    prompt: '请写第 1 卷第 3 章正文，目标 5000 字。严格延续当前章节细纲、世界设定、人物状态和上一章结尾；不要跳过关键冲突，不要用总结代替场景。先给出计划，待我确认后再生成正文。',
  },
  {
    id: 'rewrite-chapter',
    title: '要求重写或改写正文',
    intent: '适合当前章节已经有草稿，但节奏、冲突或人物表现不满意。',
    prompt: '请重写当前章节正文。保留已有剧情事实和章节结尾方向，加强场景动作、人物动机、冲突阻力和情绪推进；删掉空泛解释，避免新增未铺垫设定。先给出重写计划和风险点。',
  },
  {
    id: 'import-assets',
    title: '从资料导入项目资产',
    intent: '适合把已有设定文档拆成大纲、角色、世界观和写作规则。',
    prompt: '我会上传一份创作资料。请根据文档只生成这些目标产物：剧情大纲、角色与人物设定、世界设定、写作规则。每个目标产物先给预览和风险说明，不要直接写入项目。',
  },
  {
    id: 'quality-review',
    title: '审稿和质量检查',
    intent: '适合检查正文、大纲或设定是否能支撑后续写作。',
    prompt: '请审查当前章节，重点检查剧情推进是否具体、人物动机是否清楚、场景链是否可见、设定引用是否一致、伏笔是否断裂。请输出问题清单、严重程度和可执行修改建议，不要直接改写。',
  },
];

const workflows: GuideWorkflow[] = [
  {
    step: '01',
    title: '先配置模型',
    body: '进入 LLM 配置，填好供应商、模型和路由。没有可用模型时，Agent 无法稳定生成计划、正文或审稿结果。',
    action: '打开 LLM 配置',
  },
  {
    step: '02',
    title: '创建或选择项目',
    body: '项目是全部大纲、章节、设定、角色和正文的容器。进入项目后，左侧导航才会显示完整创作流程。',
    action: '项目管理',
  },
  {
    step: '03',
    title: '用 Agent 说清目标',
    body: '在 Agent 工作台像聊天一样描述任务。写大纲时说明卷数、章数和风格；写正文时说明卷、章、目标字数、要延续的剧情和禁忌。',
    action: '进入 Agent 工作台',
  },
  {
    step: '04',
    title: '检查计划再审批',
    body: 'Agent 会先生成计划、步骤和风险。涉及写入项目或生成正文的动作，需要你确认后才会执行。',
    action: '查看待审批计划',
  },
  {
    step: '05',
    title: '回到编辑和素材面板复核',
    body: '生成后到正文编辑、剧情大纲、卷与章节、设定和质量报告里检查结果。发现偏差时，回到 Agent 用自然语言要求重写或修订。',
    action: '打开正文或章节',
  },
];

const writingChecklist = [
  '写正文前，最好已经有卷纲、章节细纲、角色状态和关键设定。',
  '一次任务尽量限定清楚范围，例如“第 3 章”或“第 1 卷 1 到 5 章”。',
  '需要长篇规划时，让 Agent 先给计划和预览，不要一上来要求直接写入。',
  '如果生成失败、超时或内容明显空泛，缩小范围后重试，不要把占位内容当成正式结果。',
];

const routeTips = [
  { name: 'Agent 工作台', text: '自然语言入口。写大纲、写正文、导入资料、审稿、修订正文都从这里发起。' },
  { name: '卷与章节', text: '管理卷、章节顺序和章节标题。写正文前可以先确认目标章节是否存在。' },
  { name: '剧情大纲', text: '查看项目主线、卷纲和章节规划。大纲生成后在这里复核结构是否完整。' },
  { name: '正文编辑', text: '阅读、保存和局部修订章节正文。选中段落后也可以让 Agent 只改一段。' },
  { name: '批量生成', text: '当多个章节已经有细纲时，用它批量生产正文，更适合连续章节。' },
  { name: '质量报告', text: '查看 AI 审稿结果和问题项，用于决定是否重写、润色或补设定。' },
];

function copyTextWithFallback(text: string) {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.top = '0';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  textarea.setSelectionRange(0, text.length);

  try {
    return document.execCommand('copy');
  } finally {
    document.body.removeChild(textarea);
  }
}

export function UserGuidePanel({
  hasProject,
  onNavigateToProjects,
  onNavigateToAgent,
  onNavigateToVolumes,
  onNavigateToGenerate,
  onNavigateToLlmConfig,
}: UserGuidePanelProps) {
  const [copyFeedback, setCopyFeedback] = useState<{ id: string; ok: boolean } | null>(null);
  const primaryActions = useMemo(
    () => [
      { label: '配置模型', onClick: onNavigateToLlmConfig },
      { label: hasProject ? '进入 Agent' : '创建项目', onClick: hasProject ? onNavigateToAgent : onNavigateToProjects },
      { label: '卷与章节', onClick: hasProject ? onNavigateToVolumes : onNavigateToProjects },
      { label: '批量生成', onClick: hasProject ? onNavigateToGenerate : onNavigateToProjects },
    ],
    [hasProject, onNavigateToAgent, onNavigateToGenerate, onNavigateToLlmConfig, onNavigateToProjects, onNavigateToVolumes],
  );

  const handleCopyPrompt = async (item: GuidePrompt) => {
    let copied = false;

    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(item.prompt);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      copied = copyTextWithFallback(item.prompt);
    }

    setCopyFeedback({ id: item.id, ok: copied });
    window.setTimeout(() => setCopyFeedback((current) => (current?.id === item.id ? null : current)), 1600);
  };

  return (
    <section className="user-guide-shell" aria-label="用户操作说明">
      <div className="user-guide-header">
        <div>
          <div className="user-guide-header__eyebrow">User Manual</div>
          <h1>用户操作说明</h1>
          <p>
            这是一份面向创作流程的速查手册：先把任务说清楚，再审计划，最后确认写入。下面的示例可以直接复制到 Agent 工作台使用。
          </p>
        </div>
        <div className="user-guide-actions" aria-label="常用入口">
          {primaryActions.map((action) => (
            <button key={action.label} type="button" onClick={action.onClick}>
              {action.label}
            </button>
          ))}
        </div>
      </div>

      <div className="user-guide-layout">
        <section className="user-guide-section user-guide-section--wide">
          <div className="user-guide-section__head">
            <span>流程</span>
            <h2>从空项目到正文的推荐路径</h2>
          </div>
          <div className="user-guide-flow">
            {workflows.map((item) => (
              <article key={item.step} className="user-guide-flow__item">
                <div className="user-guide-flow__step">{item.step}</div>
                <div>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                  <span>{item.action}</span>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="user-guide-section">
          <div className="user-guide-section__head">
            <span>提示词</span>
            <h2>常用指令示例</h2>
          </div>
          <div className="user-guide-prompt-list">
            {guidePrompts.map((item) => (
              <article key={item.id} className="user-guide-prompt">
                <div className="user-guide-prompt__head">
                  <div>
                    <h3>{item.title}</h3>
                    <p>{item.intent}</p>
                  </div>
                  <button type="button" onClick={() => void handleCopyPrompt(item)}>
                    {copyFeedback?.id === item.id ? (copyFeedback.ok ? '已复制' : '复制失败') : '复制'}
                  </button>
                </div>
                <blockquote>{item.prompt}</blockquote>
              </article>
            ))}
          </div>
        </section>

        <aside className="user-guide-aside">
          <section className="user-guide-section">
            <div className="user-guide-section__head">
              <span>面板</span>
              <h2>各入口负责什么</h2>
            </div>
            <dl className="user-guide-route-list">
              {routeTips.map((item) => (
                <div key={item.name}>
                  <dt>{item.name}</dt>
                  <dd>{item.text}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="user-guide-section user-guide-warning">
            <div className="user-guide-section__head">
              <span>注意</span>
              <h2>写作任务前检查</h2>
            </div>
            <ul>
              {writingChecklist.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </section>
  );
}
