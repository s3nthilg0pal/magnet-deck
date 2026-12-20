import {readFile,writeFile,chmod,rename,mkdir} from 'node:fs/promises'
import {dirname,join} from 'node:path'

export function getConfigPath(){
  return process.env.CONFIG_PATH||join(import.meta.dirname,'config.json')
}

export function normalizeServiceUrl(raw,label='Service'){
  if(raw===undefined||raw===null) return ''
  if(typeof raw!=='string') throw new Error(label+' URL must be a string')
  const trimmed=raw.trim()
  if(!trimmed) return ''
  let parsed
  try{
    parsed=new URL(trimmed)
  }catch{
    throw new Error('Invalid '+label+' URL')
  }
  if(parsed.protocol!=='http:'&&parsed.protocol!=='https:'){
    throw new Error(label+' URL must start with http:// or https://')
  }
  return trimmed.replace(/\/+$/,'')
}

export async function loadConfig(){
  const env=process.env
  let stored={}
  try{
    const raw=await readFile(getConfigPath(),'utf8')
    const parsed=JSON.parse(raw)
    if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)) stored=parsed
  }catch(err){
    if(err?.code!=='ENOENT') throw err
  }
  return {
    qbit:{
      url:String(stored.qbit?.url??env.QBIT_URL??'').trim().replace(/\/+$/,''),
      username:String(stored.qbit?.username??env.QBIT_USERNAME??'').trim(),
      password:String(stored.qbit?.password??env.QBIT_PASSWORD??'')
    },
    radarr:{
      url:String(stored.radarr?.url??env.RADARR_URL??'').trim().replace(/\/+$/,''),
      apiKey:String(stored.radarr?.apiKey??env.RADARR_KEY??'').trim(),
      category:String(stored.radarr?.category??env.RADARR_CATEGORY??'radarr').trim()||'radarr'
    },
    sonarr:{
      url:String(stored.sonarr?.url??env.SONARR_URL??'').trim().replace(/\/+$/,''),
      apiKey:String(stored.sonarr?.apiKey??env.SONARR_KEY??'').trim(),
      category:String(stored.sonarr?.category??env.SONARR_CATEGORY??'sonarr').trim()||'sonarr'
    }
  }
}

export function getStatus(config){
  return [
    Boolean(config.qbit.url&&config.qbit.username&&config.qbit.password),
    Boolean(config.radarr.url&&config.radarr.apiKey),
    Boolean(config.sonarr.url&&config.sonarr.apiKey)
  ]
}

export function toPublicSettings(config){
  const status=getStatus(config)
  return {
    qbit:{
      url:config.qbit.url,
      username:config.qbit.username,
      hasPassword:Boolean(config.qbit.password),
      configured:status[0]
    },
    radarr:{
      url:config.radarr.url,
      category:config.radarr.category,
      hasApiKey:Boolean(config.radarr.apiKey),
      configured:status[1]
    },
    sonarr:{
      url:config.sonarr.url,
      category:config.sonarr.category,
      hasApiKey:Boolean(config.sonarr.apiKey),
      configured:status[2]
    }
  }
}

export async function saveConfig(patch){
  const current=await loadConfig()
  const next={
    qbit:{...current.qbit},
    radarr:{...current.radarr},
    sonarr:{...current.sonarr}
  }

  if(patch.qbit&&typeof patch.qbit==='object'){
    const p=patch.qbit
    if('url' in p) next.qbit.url=normalizeServiceUrl(p.url,'qBittorrent')
    if('username' in p&&typeof p.username==='string') next.qbit.username=p.username.trim()
    if(p.clearPassword===true||next.qbit.url===''){
      next.qbit.password=''
    }else if(typeof p.password==='string'&&p.password!==''){
      next.qbit.password=p.password
    }
  }

  for(const [key,label] of [['radarr','Radarr'],['sonarr','Sonarr']]){
    if(patch[key]&&typeof patch[key]==='object'){
      const p=patch[key]
      if('url' in p) next[key].url=normalizeServiceUrl(p.url,label)
      if('category' in p&&typeof p.category==='string'){
        next[key].category=p.category.trim()||key
      }
      if(p.clearApiKey===true||next[key].url===''){
        next[key].apiKey=''
      }else if(typeof p.apiKey==='string'&&p.apiKey!==''){
        next[key].apiKey=p.apiKey.trim()
      }
    }
  }

  const configPath=getConfigPath()
  await mkdir(dirname(configPath),{recursive:true})
  const tmp=`${configPath}.tmp.${process.pid}.${Date.now()}`
  await writeFile(tmp,JSON.stringify(next,null,2)+'\n',{mode:0o600})
  await chmod(tmp,0o600)
  await rename(tmp,configPath)
  return next
}
