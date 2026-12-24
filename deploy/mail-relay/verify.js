// Only the public key lives in Lambda. The matching signing key stays on the
// game server, outside its game assets, source and database.
import { createHash, createPublicKey, verify } from 'node:crypto'

export function signature(headers, publicKey, now = Date.now()) {
  const token = Object.entries(headers ?? {}).find(([key])=>key.toLowerCase()==='x-beezers-auth')?.[1]
  if (typeof token !== 'string' || !/^v1\.\d{13}\.[A-Za-z0-9_-]{22}\.[a-f0-9]{64}\.[A-Za-z0-9_-]{86}$/.test(token)) return
  const [,stamp,nonce,hash,sig] = token.split('.')
  if (Math.abs(now - Number(stamp)) > 45000) return
  const key = createPublicKey({key: Buffer.from(publicKey,'base64'), type:'spki', format:'der'})
  const bytes = Buffer.from('beezers-mail/v1\n'+stamp+'\n'+nonce+'\n'+hash)
  if (key.asymmetricKeyType==='ed25519' && verify(null,bytes,key,Buffer.from(sig,'base64url'))) return hash
}

export const authorize = (event, key, ip) => {
  // A request authorizer does not receive the body. Authenticate its hash
  // here, then check the bytes again in the proxy handler.
  const hash = signature(event.headers,key)
  if(!hash || event.requestContext?.identity?.sourceIp!==ip || !event.methodArn?.endsWith('/v1/POST/deliver')) throw Error('Unauthorized')
  return {principalId:'beezers-mailer',policyDocument:{Version:'2012-10-17',Statement:[
    {Action:'execute-api:Invoke',Effect:'Allow',Resource:event.methodArn}
  ]},context:{hash}}
}

export function envelope(event,key,ip) {
  if(event.httpMethod!=='POST'||event.path!=='/deliver'||event.isBase64Encoded ||
    event.requestContext?.identity?.sourceIp!==ip || typeof event.body!=='string' || event.body.length>512)return
  const signed = signature(event.headers,key)
  if(!signed || event.requestContext?.authorizer?.hash!==signed ||
      createHash('sha256').update(event.body).digest('hex')!==signed) return
  let data
  try{data=JSON.parse(event.body)}catch{return}
  if(!data||typeof data!=='object'||Array.isArray(data))return
  const {to,mode,code}=data
  if(typeof to!=='string'||to.length>254||!/^[A-Za-z0-9._%'+-]+@[A-Za-z0-9.-]+\.[a-zA-Z]{2,}$/.test(to) || /[\r\n]/.test(to))return
  const verification=mode==='register'||mode==='reset'
  let subject='Beezers account request',body
  if(verification){
    const pattern=mode==='reset'?/^\d{6}$/:/^\d{8}$/
    if(Object.keys(data).length!==3||typeof code!=='string'||!pattern.test(code))return
    subject=mode==='register'?'Verify your Beezers account':'Reset your Beezers password'
    body='Your Beezers code is '+code+'.\n\nEnter it in the game or browser where you requested it. It expires in 10 minutes. Never share it.'
  }else{
    if(Object.keys(data).length!==2)return
    if(mode==='exists')body='This email is already registered with Beezers. You can sign in or request a password reset at https://beezers.io/community/#account.'
    else if(mode==='missing')body='There is no Beezers account for this address. You can create one at https://beezers.io/community/#register.'
    else return
  }
  return {to,subject,text:body+'\n\nIf you did not request this, ignore this email.\nBeezers · https://beezers.io/'}
}
