'use client';

import { useMemo, useState } from 'react';

import { groupAgentGuidePrompts, type AgentGuidePrompt } from '../lib/agentGuidePrompts';

type GuideWorkflow = {
  step: string;
  title: string;
  body: string;
  action: string;
};

type ConversationRule = {
  label: string;
  title: string;
  body: string;
};

type RouteTip = {
  name: string;
  text: string;
};

interface UserGuidePanelProps {
  hasProject: boolean;
  onNavigateToProjects: () => void;
  onNavigateToAgent: () => void;
  onNavigateToVolumes: () => void;
  onNavigateToGenerate: () => void;
  onNavigateToLlmConfig: () => void;
}

const conversationRules: ConversationRule[] = [
  {
    label: '目标',
    title: '先说你要得到什么',
    body: '例如“生成第一卷大纲”“改写第一卷第一章正文”“只审稿不改写”。目标越明确，Agent 越容易选对工具链。',
  },
  {
    label: '范围',
    title: '把卷、章、素材范围说完整',
    body: '写正文时说明第几卷第几章、目标字数；改设定时说明要改哪个角色、设定或时间线；长任务用起止章节缩小边界。',
  },
  {
    label: '约束',
    title: '告诉 Agent 什么必须保留',
    body: '包括已确认剧情事实、人物动机、结尾方向、视角、文风、禁写内容、不能直接写入等审批边界。',
  },
  {
    label: '确认',
    title: '先审计划再执行写入',
    body: '涉及正文、章节细纲、设定和项目资产写入时，让 Agent 先给计划和预览。你确认后，它才会调用写入类功能。',
  },
];

const workflows: GuideWorkflow[] = [
  {
    step: '01',
    title: '配置模型与路由',
    body: '进入 LLM 配置，确认规划、生成、润色等路由可用。没有可用模型时，Agent 只能停在失败或等待重试。',
    action: '打开 LLM 配置',
  },
  {
    step: '02',
    title: '选项目和目标章节',
    body: '项目决定 Agent 能读取哪些大纲、角色、设定和正文；选中章节后，“当前章节”这类说法才有明确上下文。',
    action: '项目管理 / 卷与章节',
  },
  {
    step: '03',
    title: '用自然语言下任务',
    body: '按“目标 + 范围 + 约束 + 是否写入”的格式描述。你不需要说工具名，但要把业务目标说具体。',
    action: '进入 Agent 工作台',
  },
  {
    step: '04',
    title: '审计划和预览',
    body: '先看 Agent 选的范围、步骤、风险和预览内容。发现目标偏了，直接回复“先不要执行，请重新规划”。',
    action: '查看审批计划',
  },
  {
    step: '05',
    title: '确认执行并复核结果',
    body: '确认后 Agent 才会调用写入或生成类功能。完成后回到正文、大纲、设定、质量报告等面板复核。',
    action: '回到对应面板',
  },
];

const writingChecklist = [
  '写正文前，最好已有卷纲、章节细纲、角色状态、关键设定和写作规则。',
  '一次任务尽量限定清楚范围，例如“第一卷第一章”或“第一卷 1 到 3 章”。',
  '涉及写入项目资产时，先要计划和预览；确认前不要让 Agent 直接落库。',
  '如果 Agent 问澄清问题，优先回答范围、数量、是否写入和保留哪些事实。',
  '生成失败、超时或内容明显空泛时，缩小范围后重试，不要把占位或低质量结果当正式内容。',
];

const routeTips: RouteTip[] = [
  { name: 'Agent 工作台', text: '自然语言总入口。大纲、正文、改写、导入、审稿、设定补全、时间线预览都可以从这里发起。' },
  { name: '正文编辑', text: '阅读和保存章节正文。选中一段后，可以把选区和草稿版本一起交给 Agent，只改这一段。' },
  { name: '卷与章节', text: '管理卷、章节顺序和标题。发起“第几卷第几章”任务前，先确认目标章节存在。' },
  { name: '剧情大纲', text: '查看项目主线、卷纲和章节规划。大纲类任务完成后，在这里复核结构是否完整。' },
  { name: '批量生成', text: '适合多个章节已经有细纲后批量生产正文；如果是复杂改写，优先走 Agent 工作台。' },
  { name: '质量报告', text: '查看 AI 审稿结果和问题项，用来决定下一轮是重写、润色、补设定还是修细纲。' },
  { name: '设定与素材面板', text: '世界设定、角色、关系、时间线、场景卡和写作规则是后续生成的上下文来源。' },
  { name: '提示词管理', text: '维护底层模板和版本。日常创作通常不用改模板，直接用 Agent 说清任务即可。' },
];

const communicationFormula = [
  '我要做什么：生成 / 改写 / 润色 / 审查 / 导入 / 补设定',
  '目标范围：第几卷、第几章、哪一段、哪个角色或哪类资产',
  '必须保留：已确认事实、结尾方向、人物动机、设定边界',
  '质量要求：字数、节奏、冲突强度、文风、禁忌和输出格式',
  '执行边界：先给计划和预览，确认后再写入或应用',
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
  const promptGroups = useMemo(() => groupAgentGuidePrompts(), []);
  const primaryActions = useMemo(
    () => [
      { label: '配置模型', onClick: onNavigateToLlmConfig },
      { label: hasProject ? '进入 Agent' : '创建项目', onClick: hasProject ? onNavigateToAgent : onNavigateToProjects },
      { label: '卷与章节', onClick: hasProject ? onNavigateToVolumes : onNavigateToProjects },
      { label: '批量生成', onClick: hasProject ? onNavigateToGenerate : onNavigateToProjects },
    ],
    [hasProject, onNavigateToAgent, onNavigateToGenerate, onNavigateToLlmConfig, onNavigateToProjects, onNavigateToVolumes],
  );

  const handleCopyPrompt = async (item: AgentGuidePrompt) => {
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
          <div className="user-guide-header__eyebrow">Agent Communication Manual</div>
          <h1>怎么和创作 Agent 沟通</h1>
          <p>
            把 Agent 当成会调用功能的创作助理：你负责说清目标、范围和边界；它负责规划步骤、调用大纲、正文、导入、审稿、设定等功能。所有会影响项目内容的动作，都先看计划和预览，再确认执行。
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

      <section className="user-guide-section user-guide-section--wide">
        <div className="user-guide-section__head">
          <span>沟通公式</span>
          <h2>一句好指令应该包含什么</h2>
        </div>
        <div className="user-guide-rule-grid">
          {conversationRules.map((item) => (
            <article key={item.label} className="user-guide-rule">
              <div className="user-guide-rule__label">{item.label}</div>
              <h3>{item.title}</h3>
              <p>{item.body}</p>
            </article>
          ))}
        </div>
        <div className="user-guide-formula">
          {communicationFormula.map((item) => (
            <span key={item}>{item}</span>
          ))}
        </div>
      </section>

      <section className="user-guide-section user-guide-section--wide">
        <div className="user-guide-section__head">
          <span>流程</span>
          <h2>从任务到功能调用的推荐路径</h2>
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

      <div className="user-guide-layout">
        <section className="user-guide-section">
          <div className="user-guide-section__head">
            <span>提示词</span>
            <h2>常用指令示例</h2>
          </div>
          <div className="user-guide-prompt-groups">
            {promptGroups.map((group) => (
              <section key={group.category} className="user-guide-prompt-group">
                <div className="user-guide-prompt-group__title">{group.category}</div>
                <div className="user-guide-prompt-list">
                  {group.items.map((item) => (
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
                      <div className="user-guide-prompt__outcome">{item.outcome}</div>
                    </article>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </section>

        <aside className="user-guide-aside">
          <section className="user-guide-section">
            <div className="user-guide-section__head">
              <span>入口</span>
              <h2>各面板负责什么</h2>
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
              <span>检查</span>
              <h2>发送任务前看一眼</h2>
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
