import type { LedgerReadInvocation, NativeReadRequest } from "./semantic-domain.js"

export function isRecoverableSemanticReadRefusal(error:unknown){
  // Structured native error discriminants qualified in A02.2. Never read
  // private rule/resource diagnostics or infer allow from failed assertions.
  if(!error||typeof error!=="object"||!("_tag" in error)||error._tag!=="Tool.Error"||
    !("error" in error)||!error.error||typeof error.error!=="object"||!("_tag" in error.error))return false
  return error.error._tag==="Permission.BlockedError"||error.error._tag==="Permission.CorrectedError"
}
export function semanticNativeReadRequest(invocation:LedgerReadInvocation,resources:readonly string[],digest?:string):NativeReadRequest{
  return Object.freeze({action:"read",resources:Object.freeze([...new Set(resources)]),sessionID:invocation.sessionID,agent:invocation.agent,
    source:Object.freeze({type:"tool",messageID:invocation.messageID,id:invocation.callID}),
    metadata:Object.freeze({purpose:"historical-engineering-evidence",recipient_session_id:invocation.sessionID,
      ...(digest===undefined?{}:{view_sha256:digest})})})
}
