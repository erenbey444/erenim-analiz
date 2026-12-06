import { FootballService } from '../../server/futbol-v2/service.mjs';
const service=new FootballService(process.cwd());
const jobIndex=process.argv.indexOf('--job-id'),jobId=jobIndex>=0?process.argv[jobIndex+1]:null;
try {
  const result=await service.validateModels();
  if(jobId)service.store.event('job',{kind:'model-validation',status:'complete',jobId,approved:result.approved,reports:result.reports.length});
  if(!process.argv.includes('--quiet'))console.log(JSON.stringify({approved:result.approved,reports:result.reports.map(r=>({source:r.scope.provider,league:r.scope.league,selectedModel:r.selectedModel,rows:r.rows,samples:r.samples,calibration:r.calibrationCount,test:r.testCount,rawLogLoss:r.raw.logLoss,calibratedLogLoss:r.calibrated.logLoss,baselineLogLoss:r.baseline.logLoss,brier:r.calibrated.brier,ece:r.calibrated.ece,eligible:r.eligible,reasons:r.reasons})),note:result.note},null,2));
}catch(e){if(jobId)service.store.event('job',{kind:'model-validation',status:'failed',jobId,message:'Doğrulama tamamlanamadı; son geçerli sonuçlar korundu.'});process.exitCode=1;
}finally{service.store.close();}
