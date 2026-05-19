import { PLATFORM_PLANNING_PROFILE_KEYS } from '../../agent-tools/tools/platform-planning-profiles';

export const PLATFORM_PLANNING_PROFILE_PLANNER_GUIDANCE = [
  `Platform pacing targets must be expressed as structured platformPlanningProfileKey tool args, using one of: ${PLATFORM_PLANNING_PROFILE_KEYS.join(', ')}.`,
  'When the user asks for a platform style such as 番茄向, 起点向, 晋江向, 七猫向, 飞卢向, 纵横向, 红袖/潇湘向, 知乎故事向, 出版文学向, or custom, the LLM Planner should choose the matching key and pass it to generate_volume_outline_preview, generate_story_units_preview, and every generate_chapter_outline_preview step.',
  'Examples: 按番茄节奏规划 -> fanqie_like; 按起点节奏 -> qidian_like; 按晋江向强化关系递进 -> jinjiang_like; 按知乎故事反转节奏 -> zhihu_story_like.',
  'Do not invent backend keyword parsing for platform aliases. If the intended platform is unclear, omit platformPlanningProfileKey and let project creativeProfile/platformPlanningProfile default apply, or ask for clarification when the ambiguity blocks planning.',
];
