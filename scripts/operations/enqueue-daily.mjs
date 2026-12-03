import { configure, tasks } from '@trigger.dev/sdk';
import { DAILY_TASK, dailyInput, serviceUrl } from '../../src/lib/shared-intelligence/operations/daily.ts';

const { day } = dailyInput.parse({ day: process.argv[2] });
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
if (day >= today) throw new Error('请选择已结束的北京时间自然日。');
if (!process.env.TRIGGER_SECRET_KEY) throw new Error('缺少 Trigger.dev 目标环境凭据。');
configure({ baseURL: serviceUrl(process.env.TRIGGER_API_URL), accessToken: process.env.TRIGGER_SECRET_KEY });
const run = await tasks.trigger(DAILY_TASK, { day }, { idempotencyKey: DAILY_TASK + ':' + day, idempotencyKeyTTL: '7d' });
console.log(run.id);
