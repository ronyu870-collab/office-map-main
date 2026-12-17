import { deploymentLimits, modelSchema, type RegisteredModel } from '../../intelligence/control/config';

export const DEFAULT_AGENT_MODEL = 'deepseek-flash';
export const DEEPSEEK_FLASH_MODELS: readonly string[] = [DEFAULT_AGENT_MODEL, 'deepseek-v4-flash'];
export const DEEPSEEK_PRO_MODEL = 'deepseek-v4-pro';
export const DEEPSEEK_PRO_PEAK_RATES = { input: 1.32, output: 3.96 } as const;
export function deepseekFlashVisionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.DEEPSEEK_VISION_ATTESTED?.trim().toLowerCase() !== 'false';
}

export function deepSeekModelForMode(mode?: 'quick' | 'professional' | 'deep', env: NodeJS.ProcessEnv = process.env) {
  const modeModel = mode && env[`DEEPSEEK_CHAT_MODEL_${mode.toUpperCase()}`]?.trim();
  const globalModel = env.DEEPSEEK_CHAT_MODEL?.trim() || env.DEEPSEEK_MODEL?.trim();
  const fallback = mode === 'deep' || mode === 'professional' ? DEEPSEEK_PRO_MODEL : DEFAULT_AGENT_MODEL;
  const model = modeModel
    || (mode === 'deep' && (!globalModel || DEEPSEEK_FLASH_MODELS.includes(globalModel)) ? DEEPSEEK_PRO_MODEL : globalModel)
    || fallback;
  return { model, thinkingConfigured: mode !== 'quick' && (!!modeModel || mode === 'deep' && model === DEEPSEEK_PRO_MODEL) };
}

/** Exact deployed identities and existing planning upper rates. No discovery or paid probe. */
export function environmentModels(env:NodeJS.ProcessEnv=process.env) {
  const models:RegisteredModel[]=[];let hard:ReturnType<typeof deploymentLimits>|null=null;
  try{hard=deploymentLimits(env);}catch{/* Keep emergency management available; never fabricate valid hard limits. */}
  const add=(provider:'deepseek'|'openai',model:string,inputRate:number,outputRate:number,think=false,vision?:true)=>{
    const id=`environment-${provider}-${model}`;
    if(!hard||models.some(m=>m.id===id)||!Number.isFinite(inputRate)||!Number.isFinite(outputRate))return;
    const parsed=modelSchema.safeParse({id,provider,model,name:model,enabled:true,verification:'environment_legacy',verifiedAt:null,
      tools:true,structured:true,streaming:true,reasoning:think ? true : null,continuation:think,contextLimit:null,outputLimit:hard.outputTokens,
      ...(vision && {vision}),
      inputRate,cachedInputRate:null,outputRate,currency:'USD',priceSource:'existing_deployment_planning_upper_rates_not_invoice',priceDate:null});
    if(parsed.success)models.push(parsed.data);
  };
  if (env.DEEPSEEK_API_KEY?.trim()) {
    for (const mode of ['deep', 'professional', 'quick', undefined] as const) {
      const { model, thinkingConfigured } = deepSeekModelForMode(mode, env);
      const flash = DEEPSEEK_FLASH_MODELS.includes(model);
      if (!flash && model !== DEEPSEEK_PRO_MODEL) continue;
      const pro = model === DEEPSEEK_PRO_MODEL;
      add('deepseek', model, pro ? DEEPSEEK_PRO_PEAK_RATES.input : .3, pro ? DEEPSEEK_PRO_PEAK_RATES.output : 1.2,
        thinkingConfigured, flash && deepseekFlashVisionEnabled(env) ? true : undefined);
    }
    if (models.some(model => model.model === DEEPSEEK_PRO_MODEL)) add('deepseek', DEFAULT_AGENT_MODEL, .3, 1.2);
  }
  if(env.AI_OPENAI_ENABLED==='true'&&env.OPENAI_API_KEY?.trim())for(const mode of ['QUICK','PROFESSIONAL','DEEP']){
    const model=env[`OPENAI_AGENT_MODEL_${mode}`]?.trim()||env.OPENAI_AGENT_MODEL?.trim();
    if(model&&/^(?:gpt-|o[134](?:-|$))[a-zA-Z0-9._-]*$/.test(model))add('openai',model,Number(env.OPENAI_AGENT_INPUT_USD_PER_MILLION),Number(env.OPENAI_AGENT_OUTPUT_USD_PER_MILLION));
  }
  return models;
}
