import { Injectable } from '@nestjs/common';
import { ToolRegistryService } from '../../../agent-tools/tool-registry.service';
import type { ToolManifestForPlanner } from '../../../agent-tools/tool-manifest.types';
import type { AgentContextV2 } from '../../agent-context-builder.service';
import type { RouteDecision, SelectedToolBundle } from '../planner-graph.state';
import { guidedToolBundles } from './guided.tool-bundle';
import { importToolBundles, selectImportProjectAssetsStrictTools } from './import.tool-bundle';
import { mdsmToolBundles } from './mdsm.tool-bundle';
import { outlineToolBundles } from './outline.tool-bundle';
import { projectOpsToolBundles } from './project-ops.tool-bundle';
import { qualityToolBundles } from './quality.tool-bundle';
import { revisionToolBundles } from './revision.tool-bundle';
import { selectTimelinePlanStrictTools, timelineToolBundles } from './timeline.tool-bundle';
import type { ToolBundleDefinition } from './tool-bundle.types';
import { worldbuildingToolBundles } from './worldbuilding.tool-bundle';
import { writingToolBundles } from './writing.tool-bundle';

export const TOOL_BUNDLE_DEFINITIONS: ToolBundleDefinition[] = [
  ...outlineToolBundles,
  ...writingToolBundles,
  ...revisionToolBundles,
  ...importToolBundles,
  ...guidedToolBundles,
  ...timelineToolBundles,
  ...qualityToolBundles,
  ...worldbuildingToolBundles,
  ...projectOpsToolBundles,
  ...mdsmToolBundles,
];

const GENERAL_TOOL_BUNDLE_NAME = 'general.toolbox';

@Injectable()
export class ToolBundleRegistry {
  constructor(private readonly tools: ToolRegistryService) {}

  listDefinitions(): ToolBundleDefinition[] {
    return [...TOOL_BUNDLE_DEFINITIONS, this.generalToolBundleDefinition()].map((definition) => this.cloneDefinition(definition));
  }

  getDefinition(name: string): ToolBundleDefinition {
    const definition = name === GENERAL_TOOL_BUNDLE_NAME
      ? this.generalToolBundleDefinition()
      : TOOL_BUNDLE_DEFINITIONS.find((item) => item.name === name);
    if (!definition) throw new Error(`ToolBundle not found: ${name}`);
    return this.cloneDefinition(definition);
  }

  resolveBundle(name: string): SelectedToolBundle {
    const definition = this.getDefinition(name);
    this.assertDefinitionToolsRegistered(definition);
    const registered = this.registeredToolNameSet();
    return {
      bundleName: definition.name,
      strictToolNames: [...definition.strictToolNames],
      optionalToolNames: (definition.optionalToolNames ?? []).filter((toolName) => registered.has(toolName)),
      ...(definition.deniedToolNames?.length ? { deniedToolNames: [...definition.deniedToolNames] } : {}),
      selectionReason: definition.plannerGuidance.join(' '),
    };
  }

  listManifestsForBundle(bundle: SelectedToolBundle): ToolManifestForPlanner[] {
    return this.tools.listManifestsForPlanner([...bundle.strictToolNames, ...bundle.optionalToolNames]);
  }

  listAllManifestsForPlanner(): ToolManifestForPlanner[] {
    return this.tools.listManifestsForPlanner();
  }

  resolveForRoute(route: Pick<RouteDecision, 'domain' | 'intent' | 'needsPersistence'>, context?: AgentContextV2): SelectedToolBundle {
    const definition = route.domain === 'general'
      ? this.generalToolBundleDefinition()
      : TOOL_BUNDLE_DEFINITIONS.find((item) => item.domain === route.domain && item.intents.includes(route.intent))
      ?? TOOL_BUNDLE_DEFINITIONS.find((item) => item.domain === route.domain);
    if (!definition) throw new Error(`No ToolBundle for route ${route.domain}:${route.intent}`);
    const selectedBundle = this.resolveBundle(definition.name);
    if (definition.name === 'import.project_assets') {
      const strictToolNames = selectImportProjectAssetsStrictTools(context);
      this.assertToolNamesRegistered(definition.name, strictToolNames);
      return {
        ...selectedBundle,
        strictToolNames,
        selectionReason: `${selectedBundle.selectionReason} Selected import tools are scoped by importPreviewMode and requestedAssetTypes.`,
      };
    }
    if (definition.name === 'timeline.plan') {
      const strictToolNames = selectTimelinePlanStrictTools(route);
      this.assertToolNamesRegistered(definition.name, strictToolNames);
      return {
        ...selectedBundle,
        strictToolNames,
        optionalToolNames: selectedBundle.optionalToolNames.filter((toolName) => !strictToolNames.includes(toolName)),
        selectionReason: `${selectedBundle.selectionReason} Timeline persistence tools are selected only when route.needsPersistence is true.`,
      };
    }
    return selectedBundle;
  }

  assertAllBundlesRegistered(): void {
    for (const definition of TOOL_BUNDLE_DEFINITIONS) this.assertDefinitionToolsRegistered(definition);
  }

  registeredToolCount(): number {
    return this.tools.list().length;
  }

  private assertDefinitionToolsRegistered(definition: ToolBundleDefinition): void {
    this.assertToolNamesRegistered(definition.name, definition.strictToolNames);
  }

  private assertToolNamesRegistered(label: string, referenced: string[]): void {
    const registered = this.registeredToolNameSet();
    const missing = referenced.filter((toolName) => !registered.has(toolName));
    if (missing.length) {
      throw new Error(`ToolBundle ${label} references unregistered tools: ${missing.join(', ')}`);
    }
  }

  private registeredToolNameSet(): Set<string> {
    return new Set(this.tools.list().map((tool) => tool.name));
  }

  private generalToolBundleDefinition(): ToolBundleDefinition {
    const registeredToolNames = [...this.registeredToolNameSet()];
    return {
      name: GENERAL_TOOL_BUNDLE_NAME,
      domain: 'general',
      intents: ['general', 'clarify', 'tool_manifest_selected'],
      strictToolNames: registeredToolNames,
      optionalToolNames: [],
      deniedToolNames: [],
      plannerGuidance: [
        'Use this generic toolbox only when a specialized route does not fit the user goal.',
        'Do not infer business intent in code for this route; the planner must choose concrete tools from their manifests and structured inputs.',
        'Write or persist tools still require the normal approval and structural validation gates.',
      ],
    };
  }

  private cloneDefinition(definition: ToolBundleDefinition): ToolBundleDefinition {
    return {
      ...definition,
      intents: [...definition.intents],
      strictToolNames: [...definition.strictToolNames],
      optionalToolNames: definition.optionalToolNames ? [...definition.optionalToolNames] : undefined,
      deniedToolNames: definition.deniedToolNames ? [...definition.deniedToolNames] : undefined,
      plannerGuidance: [...definition.plannerGuidance],
    };
  }
}
