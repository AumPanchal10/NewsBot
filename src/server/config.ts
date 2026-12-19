import type {
  AppSettings,
  CategoryRuleConfig,
  MediaSubcategoryRule,
  PrimaryCategory,
} from '../shared/types.ts';

export const SPREADSHEET_NAME = 'AI Intelligence Database';

export const SHEET_TABS = {
  NEWS_ARCHIVE: 'NEWS_ARCHIVE',
  SOURCE_REGISTRY: 'SOURCE_REGISTRY',
  APP_SETTINGS: 'APP_SETTINGS',
  EXECUTION_LOGS: 'EXECUTION_LOGS',
  CATEGORY_CONFIG: 'CATEGORY_CONFIG',
  WEEKLY_INSIGHTS: 'WEEKLY_INSIGHTS',
} as const;

export const SECONDARY_TAGS: Array<{ tag: string; keywords: string[] }> = [
  { tag: 'Generative AI', keywords: ['generative ai', 'genai', 'foundation model', 'text-to-'] },
  { tag: 'Agentic AI', keywords: ['agentic', 'ai agent', 'autonomous agent', 'multi-agent', 'tool use'] },
  { tag: 'LLM', keywords: ['llm', 'large language model', 'reasoning model', 'transformer', 'gpt', 'claude', 'gemini', 'llama'] },
  { tag: 'Multimodal AI', keywords: ['multimodal', 'vision-language', 'vlm', 'omni', 'audio-visual'] },
  { tag: 'Machine Learning', keywords: ['machine learning', 'ml ', 'reinforcement learning', 'fine-tuning'] },
  { tag: 'Deep Learning', keywords: ['deep learning', 'neural network', 'diffusion model'] },
  { tag: 'Computer Vision', keywords: ['computer vision', 'object detection', 'segmentation', '3d reconstruction', 'pose estimation'] },
  { tag: 'Video Generation', keywords: ['video generation', 'text-to-video', 'image-to-video', 'generative video', 'sora', 'veo', 'runway'] },
  { tag: 'Audio AI', keywords: ['audio generation', 'voice synthesis', 'speech synthesis', 'text-to-speech', 'tts', 'speech recognition', 'asr'] },
  { tag: 'Robotics', keywords: ['robotics', 'humanoid', 'physical ai', 'embodied ai'] },
  { tag: 'AI Infrastructure', keywords: ['gpu', 'inference', 'tpu', 'cuda', 'blackwell', 'cluster', 'data center', 'serving'] },
  { tag: 'AI Safety', keywords: ['ai safety', 'alignment', 'red team', 'guardrail', 'hallucination', 'evaluation benchmark'] },
  { tag: 'AI Regulation', keywords: ['regulation', 'ai act', 'policy', 'governance', 'senate', 'executive order', 'antitrust'] },
  { tag: 'Enterprise AI', keywords: ['enterprise ai', 'b2b', 'copilot', 'workflow', 'crm', 'erp', 'deployment'] },
  { tag: 'Open Source', keywords: ['open source', 'open-source', 'open-weight', 'apache 2.0', 'mit license', 'hugging face', 'github'] },
  { tag: 'RAG', keywords: ['retrieval-augmented', 'rag ', 'vector database', 'embedding', 'semantic search'] },
  { tag: 'MCP', keywords: ['model context protocol', 'mcp server', 'mcp '] },
  { tag: 'Streaming', keywords: ['streaming', 'vod', 'svod', 'avod', 'fast channel', 'netflix', 'disney+', 'prime video'] },
  { tag: 'OTT', keywords: ['ott', 'over-the-top', 'connected tv', 'ctv', 'set-top'] },
  { tag: 'Dubbing', keywords: ['dubbing', 'lip-sync', 'lip sync', 'voice cloning', 'automated dialogue'] },
  { tag: 'Localization', keywords: ['localization', 'subtitling', 'subtitle', 'multilingual', 'closed caption'] },
  { tag: 'Content Discovery', keywords: ['content discovery', 'metadata extraction', 'tagging', 'scene detection', 'catalog'] },
  { tag: 'Recommendation Systems', keywords: ['recommendation', 'personalization', 'ranking engine', 'next-watch'] },
  { tag: 'Media Analytics', keywords: ['audience intelligence', 'viewership', 'ratings', 'gracenote', 'nielsen'] },
  { tag: 'Advertising', keywords: ['ad tech', 'ad-supported', 'dynamic ad', 'commercial creative', 'shoppable'] },
  { tag: 'Copyright', keywords: ['copyright', 'likeness', 'name and likeness', 'sag-aftra', 'licensing', 'royalties', 'ip rights'] },
  { tag: 'Major Studios', keywords: ['paramount', 'warner bros', 'skydance', 'disney', 'netflix', 'nbcuniversal', 'sony pictures', 'lionsgate', 'amazon mgm'] },
  { tag: 'Confluence & Workspace', keywords: ['confluence', 'atlassian', 'rovo', 'jira', 'knowledge base'] },
];

export const MEDIA_SUBCATEGORIES: MediaSubcategoryRule[] = [
  {
    code: 'D1',
    name: 'Film and television production',
    keywords: ['filmmaking', 'film production', 'vfx', 'visual effects', 'animation', 'virtual production', 'pre-visualization', 'studio', 'post-production', 'editing'],
  },
  {
    code: 'D2',
    name: 'Video and image generation',
    keywords: ['video generation', 'text-to-video', 'generative video', 'image generation', 'text-to-image', 'diffusion', 'video synthesis', 'sora', 'veo'],
  },
  {
    code: 'D3',
    name: 'Streaming and OTT',
    keywords: ['streaming', 'ott', 'netflix', 'disney', 'amazon prime', 'hulu', 'max', 'youtube tv', 'connected tv', 'fast channel'],
  },
  {
    code: 'D4',
    name: 'Content discovery and recommendation',
    keywords: ['recommendation', 'personalization', 'content discovery', 'metadata', 'gracenote', 'content tagging', 'scene detection', 'video understanding'],
  },
  {
    code: 'D5',
    name: 'Audio, dubbing and localization',
    keywords: ['dubbing', 'localization', 'subtitle', 'subtitling', 'voice synthesis', 'voice cloning', 'lip-sync', 'audio translation', 'multilingual'],
  },
  {
    code: 'D6',
    name: 'Digital identity and copyright',
    keywords: ['copyright', 'digital likeness', 'virtual actor', 'digital character', 'sag-aftra', 'licensing', 'watermarking', 'content credentials', 'c2pa'],
  },
  {
    code: 'D7',
    name: 'Media analytics and advertising',
    keywords: ['audience intelligence', 'ad insertion', 'advertisement generation', 'media analytics', 'engagement prediction', 'brand safety', 'content moderation'],
  },
  {
    code: 'D8',
    name: 'Broadcasting and media infrastructure',
    keywords: ['broadcast', 'ibc', 'sports broadcasting', 'live production', 'transcoding', 'media supply chain', 'mam', 'media asset management', 'media archiving'],
  },
];

export function getDefaultCategoryRules(): CategoryRuleConfig[] {
  return [
    {
      id: 'CAT-A',
      category: 'AI Companies & Labs',
      groupCode: 'A',
      enabled: true,
      priorityWeight: 1.25,
      accentColor: '#6558F5',
      description: 'Official announcements, model releases, and engineering updates from frontier AI labs.',
      keywords: [
        'openai', 'anthropic', 'claude', 'deepmind', 'gemini', 'meta ai', 'llama',
        'nvidia', 'hugging face', 'foundation model', 'frontier model', 'open-weight',
        'model release', 'inference', 'robotics', 'agentic', 'multimodal',
      ],
    },
    {
      id: 'CAT-B',
      category: 'AI Research & Academia',
      groupCode: 'B',
      enabled: true,
      priorityWeight: 1.15,
      accentColor: '#21B8D5',
      description: 'Academic preprints, lab publications, benchmarks, and scientific AI discoveries.',
      keywords: [
        'arxiv', 'cs.ai', 'cs.cl', 'cs.cv', 'cs.lg', 'cs.mm', 'paper', 'preprint',
        'benchmark', 'ablation', 'csail', 'stanford hai', 'dataset', 'neural architecture',
        'evaluation', 'transformer', 'alignment',
      ],
    },
    {
      id: 'CAT-C',
      category: 'Global AI & Technology News',
      groupCode: 'C',
      enabled: true,
      priorityWeight: 1.0,
      accentColor: '#21A67A',
      description: 'Global technology journalism, funding, partnerships, regulation, and enterprise adoption.',
      keywords: [
        'acquisition', 'funding', 'valuation', 'partnership', 'enterprise', 'regulation',
        'ai act', 'policy', 'antitrust', 'cybersecurity', 'data center', 'chip',
        'investment', 'market', 'lawsuit',
      ],
    },
    {
      id: 'CAT-D',
      category: 'Media & Entertainment AI',
      groupCode: 'D',
      enabled: true,
      priorityWeight: 1.35,
      accentColor: '#E11D48',
      description: 'Priority domain vertical: generative video, OTT/streaming, dubbing, content discovery, and broadcast tech.',
      keywords: [
        'film', 'cinema', 'television', 'tv', 'streaming', 'ott', 'broadcast', 'dubbing',
        'localization', 'subtitle', 'gracenote', 'variety', 'hollywood', 'deadline',
        'ibc', 'video generation', 'scene detection', 'content metadata', 'recommendation',
        'likeness', 'copyright', 'sports broadcasting', 'vfx', 'animation', 'media',
      ],
    },
    {
      id: 'CAT-E',
      category: 'AI Products & Developer Tools',
      groupCode: 'E',
      enabled: true,
      priorityWeight: 1.05,
      accentColor: '#F2AD46',
      description: 'Practical AI apps, coding agents, MCP servers, RAG frameworks, Confluence/Atlassian AI, and open-source tools.',
      keywords: [
        'mcp', 'model context protocol', 'coding agent', 'rag', 'vector database',
        'open source', 'github', 'sdk', 'cli', 'developer tool', 'workflow automation',
        'product hunt', 'framework', 'benchmarking tool', 'copilot', 'ide',
        'confluence', 'atlassian', 'rovo',
      ],
    },
    {
      id: 'CAT-F',
      category: 'Major Studios & Entertainment Giants',
      groupCode: 'F',
      enabled: true,
      priorityWeight: 1.35,
      accentColor: '#9333EA',
      description: 'Dedicated tracking for Paramount, Warner Bros. Discovery, Skydance, Disney, Netflix, NBCUniversal, and Sony Pictures.',
      keywords: [
        'paramount', 'paramount+', 'skydance', 'warner bros', 'warner bros. discovery', 'wbd', 'hbo', 'max',
        'disney', 'disney+', 'walt disney', 'pixar', 'marvel', 'netflix', 'nbcuniversal', 'peacock',
        'sony pictures', 'lionsgate', 'amazon mgm', 'studio merger', 'box office', 'theatrical',
      ],
    },
  ];
}

export function getDefaultSettings(): AppSettings {
  return {
    workspaceName: 'Primary Intelligence Workspace',
    setupCompleted: false,
    walkthroughCompleted: false,
    userName: '',
    userEmail: '',
    automationActive: false,
    recipientEmail: '',
    emailDeliveryProvider: 'auto',
    timezone: 'Asia/Kolkata',
    deliveryHour: 8,
    deliveryMinute: 0,
    lookbackHours: 24,
    maxArticlesInDigest: 30,
    regions: ['WORLDWIDE', 'US', 'UK', 'IN'],
    language: 'en',
    enabledCategories: [
      'AI Companies & Labs',
      'AI Research & Academia',
      'Global AI & Technology News',
      'Media & Entertainment AI',
      'Major Studios & Entertainment Giants',
      'AI Products & Developer Tools',
    ] as PrimaryCategory[],
    noNewsBehavior: 'short_notice',
    archiveRetentionDays: 90,
    spreadsheetId: '',
    spreadsheetUrl: '',
    lastDigestSentAt: null,
    lastDigestFingerprint: null,
    nextScheduledRun: null,
  };
}
