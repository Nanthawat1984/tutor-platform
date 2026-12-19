import type {D1SessionDatabase} from '../auth/d1-session';

export type FinancialEnvironment='sandbox'|'live';
export type FinancialEnvironmentConfig={FINANCIAL_ENVIRONMENT?:string;PAYMENT_PROVIDER?:string;STRIPE_SECRET_KEY?:string;
  STRIPE_CONNECT_ENABLED?:string;STRIPE_CONNECT_LIVE_ENABLED?:string;STRIPE_PAYMENTS_LIVE_ENABLED?:string;STRIPE_REFUND_WORKER_ENABLED?:string;STRIPE_RECOVERY_WORKER_ENABLED?:string};
const cached=new WeakMap<D1SessionDatabase,Promise<FinancialEnvironment>>();

export function serverFinancialConfiguration():FinancialEnvironmentConfig {
  return {FINANCIAL_ENVIRONMENT:process.env.FINANCIAL_ENVIRONMENT,PAYMENT_PROVIDER:process.env.PAYMENT_PROVIDER,
    STRIPE_SECRET_KEY:process.env.STRIPE_SECRET_KEY,STRIPE_CONNECT_ENABLED:process.env.STRIPE_CONNECT_ENABLED,
    STRIPE_CONNECT_LIVE_ENABLED:process.env.STRIPE_CONNECT_LIVE_ENABLED,STRIPE_PAYMENTS_LIVE_ENABLED:process.env.STRIPE_PAYMENTS_LIVE_ENABLED,
    STRIPE_REFUND_WORKER_ENABLED:process.env.STRIPE_REFUND_WORKER_ENABLED,STRIPE_RECOVERY_WORKER_ENABLED:process.env.STRIPE_RECOVERY_WORKER_ENABLED};
}

export function readFinancialEnvironment(db:D1SessionDatabase):Promise<FinancialEnvironment> {
  const existing=cached.get(db);if(existing) return existing;
  const read=(async()=>{
    const row=await db.prepare('SELECT environment FROM application_financial_environment WHERE id=1').bind().first() as {environment?:unknown}|null;
    if(row?.environment!=='sandbox'&&row?.environment!=='live') throw new Error('financial_environment_unavailable');
    return row.environment;
  })().catch(()=>{cached.delete(db);throw new Error('financial_environment_unavailable');});
  cached.set(db,read);return read;
}

export async function assertDatabaseEnvironment(db:D1SessionDatabase,config:FinancialEnvironmentConfig) {
  const declared=config.FINANCIAL_ENVIRONMENT??'sandbox';
  if(declared!=='sandbox'&&declared!=='live') throw new Error('financial_environment_unavailable');
  const actual=await readFinancialEnvironment(db);
  if(actual!==declared) throw new Error('financial_environment_mismatch');
  return actual;
}

export function moneyConfigurationMatches(environment:FinancialEnvironment,config:FinancialEnvironmentConfig) {
  const key=config.STRIPE_SECRET_KEY?.trim()||'';
  return config.PAYMENT_PROVIDER==='stripe'&&(environment==='live'
    ?/^(sk|rk)_live_/.test(key)&&config.STRIPE_PAYMENTS_LIVE_ENABLED==='true'
    :/^(sk|rk)_test_/.test(key));
}

export function environmentAllowsRequest(environment:FinancialEnvironment,config:FinancialEnvironmentConfig,path:string,method:string) {
  const mutation=method!=='GET'&&method!=='HEAD';
  const connect=path.startsWith('/api/payments/connect/');
  if(environment==='sandbox') {
    const liveKey=/^(sk|rk)_live_/.test(config.STRIPE_SECRET_KEY?.trim()||'');
    const requested=config.PAYMENT_PROVIDER==='stripe'||[config.STRIPE_CONNECT_ENABLED,config.STRIPE_CONNECT_LIVE_ENABLED,config.STRIPE_PAYMENTS_LIVE_ENABLED,
      config.STRIPE_REFUND_WORKER_ENABLED,config.STRIPE_RECOVERY_WORKER_ENABLED].includes('true');
    return !(liveKey&&requested&&(mutation||connect));
  }
  if(connect&&config.STRIPE_CONNECT_ENABLED==='true') {
    return moneyConfigurationMatches(environment,config)&&(environment!=='live'||config.STRIPE_CONNECT_LIVE_ENABLED==='true');
  }
  // Existing Live receipts/cancellations/manual bank evidence remain usable
  // while new Checkout creation is paused. Signed webhook mode is checked below.
  return true;
}

export function allowsNewPayment(environment:FinancialEnvironment,config:FinancialEnvironmentConfig,method:string,cashSatang:number) {
  if(!Number.isSafeInteger(cashSatang)||cashSatang<0) return false;
  return environment==='sandbox'||method==='bank_transfer'||cashSatang===0||moneyConfigurationMatches(environment,config);
}

export async function assertWebhookEnvironment(db:D1SessionDatabase,livemode:unknown) {
  const environment=await readFinancialEnvironment(db);
  if(typeof livemode!=='boolean'||livemode!==(environment==='live')) throw new Error('stripe_environment_mismatch');
}
