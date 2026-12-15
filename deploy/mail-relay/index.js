import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2'
import { authorize, envelope } from './verify.js'
const ses = new SESv2Client({maxAttempts:1})
const {PUBLIC_KEY,SOURCE_IP,FROM}=process.env
const reply = statusCode => ({statusCode,headers:{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'},body:'{}'})

export const handler=async(event)=>{
  if(event.type==='REQUEST')return authorize(event,PUBLIC_KEY,SOURCE_IP)
  const message=envelope(event,PUBLIC_KEY,SOURCE_IP)
  if(!message)return reply(403)
  const part=Data=>({Data,Charset:'UTF-8'})
  try{
    const receipt=await ses.send(new SendEmailCommand({
      FromEmailAddress:FROM,
      Destination:{ToAddresses:[message.to]},
      Content:{Simple:{Subject:part(message.subject),Body:{Text:part(message.text)}}}
    }))
    return reply(receipt.MessageId ? 202 : 503)
  }catch{
    // Do not log recipient addresses, verification codes or SDK payloads.
    return reply(503)
  }
}
