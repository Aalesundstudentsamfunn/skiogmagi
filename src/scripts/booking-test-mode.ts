import { api } from './booking-api.ts';
export async function showLocalTestMode(status = api('status')) {
  try {
    const {testMode}=await status;
    if(!testMode)return false;
    const banner=document.createElement('aside');
    banner.className='booking-notice';
    banner.setAttribute('role','note');
    banner.textContent='LOKAL TESTMODUS · Ekte Stello-billetter kontrolleres. Bookinger og romkapasitet er kun testdata som lagres på denne maskinen; ingen rom bestilles i Supabase. Det er 2 testrom av hver type.';
    document.querySelector('.booking-shell')?.prepend(banner);
    return true;
  } catch {return false;}
}
