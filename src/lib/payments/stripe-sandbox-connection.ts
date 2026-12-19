import {getStripeClient} from './stripe';
import {logEvent} from '../log';

/** Read-only own-account lookup; never uses a Live key or creates a payment. */
export async function verifyStripeSandboxAccount(expectedAccountId:string,
  readAccount?:()=>Promise<{id:string}>) {
  if(!/^acct_[A-Za-z0-9]+$/.test(expectedAccountId)) throw new Error('invalid_connection_account');
  if(!/^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY?.trim()||'')) {
    logEvent('warn','stripe_connection_check_failed',{reason:'test_key_required'});
    throw new Error('stripe_connection_requires_test_key');
  }
  const lookup=async()=>readAccount?readAccount():(async()=>{
    const client=getStripeClient();
    if(!client) throw new Error('stripe_not_configured');
    return client.accounts.retrieve(null,undefined,{timeout:10000,maxNetworkRetries:0});
  })();
  let account:{id:string};
  try {account=await lookup();}
  catch {logEvent('warn','stripe_connection_check_failed',{reason:'account_lookup_failed'});throw new Error('stripe_connection_lookup_failed');}
  if(account.id!==expectedAccountId) {
    logEvent('warn','stripe_connection_check_failed',{reason:'account_mismatch'});
    throw new Error('stripe_connection_account_mismatch');
  }
  return account.id;
}
