import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {normalizeMagnet,extractMagnetName,parseMagnet} from './magnet.mjs'
import {loadConfig,saveConfig,getStatus,toPublicSettings,normalizeServiceUrl} from './config.mjs'

const env=process.env
const MAX_BODY_BYTES=65536

export class HttpError extends Error{
  constructor(status,message){
    super(message)
    this.status=status
  }
}

function check(ok,message,status=400){
  if(!ok) throw new HttpError(status,message)
}

function parsePort(raw){
  if(raw===undefined||raw==='') return 3210
  if(!/^\d+$/.test(String(raw))) throw new Error('PORT must be an integer between 1 and 65535')
  const value=Number(raw)
  if(!Number.isInteger(value)||value<1||value>65535) throw new Error('PORT must be an integer between 1 and 65535')
  return value
}

async function parseJson(service,res){
  try{
    return await res.json()
  }catch{
    throw new HttpError(502,service+' returned an invalid JSON response. Check the URL.')
  }
}

async function request(service,baseUrl,path,options={}){
  const base=baseUrl?.replace(/\/+$/,'')
  check(base,'Configure '+service+' in Settings')
  let response
  try{
    response=await fetch(base+path,{redirect:'error',signal:AbortSignal.timeout(15000),...options})
  }catch(err){
    if(err?.name==='TimeoutError'||err?.name==='AbortError'){
      throw new HttpError(504,service+' timed out.')
    }
    throw new HttpError(502,'Cannot reach '+service+'. Check the URL and connection.')
  }
  if(!response.ok){
    const details=await response.json().catch(()=>null)
    const msg=details?.message||details?.[0]?.errorMessage||''
    throw new HttpError(502,`${service} HTTP ${response.status}${msg?' '+msg:''}`)
  }
  return response
}

async function qbit(qbitCfg){
  const base=qbitCfg?.url?.replace(/\/+$/,'')
  check(base,'Configure qBittorrent in Settings')
  check(qbitCfg.username&&qbitCfg.password,'Set qBittorrent credentials in Settings')
  const headers={Referer:base+'/'}
  const res=await request('QBIT',base,'/api/v2/auth/login',{
    headers,
    method:'POST',
    body:new URLSearchParams({username:qbitCfg.username,password:qbitCfg.password})
  })
  const loginText=(await res.text()).trim()
  check(res.status===204||loginText==='Ok.','qBittorrent login failed',502)
  const setCookies=typeof res.headers.getSetCookie==='function'
    ? res.headers.getSetCookie()
    : (res.headers.get('set-cookie')?[res.headers.get('set-cookie')]:[])
  const cookie=setCookies.map(c=>c.split(';')[0]).filter(Boolean).join('; ')
  if(cookie) headers.Cookie=cookie
  const call=(path,body)=>request('QBIT',base,'/api/v2/torrents/'+path,{headers,body,method:body?'POST':'GET'})
  call.logout=async()=>{
    try{
      await request('QBIT',base,'/api/v2/auth/logout',{headers,method:'POST'})
    }catch{
      // Ignore logout failures; primary operation already completed or threw.
    }
  }
  return call
}

function isQbitAddAccepted(status,text){
  if(status===204||text==='Ok.') return true
  try{
    const parsed=JSON.parse(text)
    if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)){
      return (
        Number(parsed.success_count||0)>0||
        Number(parsed.pending_count||0)>0||
        (Array.isArray(parsed.added_torrent_ids)&&parsed.added_torrent_ids.length>0)
      )
    }
  }catch{
    // Non-JSON legacy response handled by explicit 'Ok.' check above.
  }
  return false
}

function makeArr(service,cfg){
  check(cfg?.url,'Configure '+service+' URL in Settings')
  check(cfg?.apiKey,'Set '+service+' API key in Settings')
  return async function arr(path,data){
    const headers={'X-Api-Key':cfg.apiKey}
    const init={headers,method:data!==undefined?'POST':'GET'}
    if(data!==undefined){
      headers['Content-Type']='application/json'
      init.body=JSON.stringify(data)
    }
    const res=await request(service,cfg.url,'/api/v3/'+path,init)
    return parseJson(service,res)
  }
}

export async function api(input){
  check(input!==null&&typeof input==='object'&&!Array.isArray(input),'Invalid request body')
  const {action,type,term,hint,year,id,magnet,root,profile}=input

  if(action==='status'){
    return getStatus(await loadConfig())
  }

  if(action==='getSettings'){
    return toPublicSettings(await loadConfig())
  }

  if(action==='saveSettings'){
    check(input.settings&&typeof input.settings==='object'&&!Array.isArray(input.settings),'Invalid settings')
    let saved
    try{
      saved=await saveConfig(input.settings)
    }catch(err){
      throw new HttpError(400,err instanceof Error?err.message:'Invalid settings')
    }
    return {settings:toPublicSettings(saved),status:getStatus(saved)}
  }

  if(action==='testService'){
    const svc=input.service
    check(svc==='qbit'||svc==='radarr'||svc==='sonarr','Invalid service')
    const current=await loadConfig()
    const override=input.config&&typeof input.config==='object'?input.config:{}
    if(svc==='qbit'){
      let url=current.qbit.url
      if('url' in override){
        try{
          url=normalizeServiceUrl(override.url,'qBittorrent')
        }catch(err){
          throw new HttpError(400,err instanceof Error?err.message:'Invalid qBittorrent URL')
        }
      }
      const merged={
        url,
        username:typeof override.username==='string'?override.username.trim():current.qbit.username,
        password:typeof override.password==='string'&&override.password!==''?override.password:current.qbit.password
      }
      const qb=await qbit(merged)
      try{
        const categories=await parseJson('QBIT',await qb('categories'))
        const count=categories&&typeof categories==='object'?Object.keys(categories).length:0
        const missing=[]
        for(const key of ['radarr','sonarr']){
          const cat=current[key].category
          if(current[key].url&&cat&&!(categories&&Object.hasOwn(categories,cat))){
            missing.push(cat)
          }
        }
        const suffix=missing.length?` Missing categories: ${missing.join(', ')}.`:''
        return {ok:true,message:`Connected to qBittorrent (${count} categor${count===1?'y':'ies'}).${suffix}`}
      }finally{
        await qb.logout()
      }
    }
    const label=svc==='radarr'?'Radarr':'Sonarr'
    const upper=label.toUpperCase()
    let url=current[svc].url
    if('url' in override){
      try{
        url=normalizeServiceUrl(override.url,label)
      }catch(err){
        throw new HttpError(400,err instanceof Error?err.message:'Invalid '+label+' URL')
      }
    }
    const merged={
      url,
      apiKey:typeof override.apiKey==='string'&&override.apiKey!==''?override.apiKey.trim():current[svc].apiKey,
      category:typeof override.category==='string'&&override.category.trim()?override.category.trim():current[svc].category
    }
    const arr=makeArr(upper,merged)
    const [sysStatus,folders,profiles]=await Promise.all([
      arr('system/status'),
      arr('rootfolder'),
      arr('qualityprofile')
    ])
    const version=sysStatus?.version||'?'
    return {
      ok:true,
      message:`Connected to ${label} v${version} (${folders.length} root folder${folders.length===1?'':'s'}, ${profiles.length} profile${profiles.length===1?'':'s'}).`
    }
  }

  check(action==='search'||action==='add','Invalid action')
  const config=await loadConfig()

  async function searchService(serviceType,searchTerm){
    const isMovie=serviceType==='movie'
    const svcKey=isMovie?'radarr':'sonarr'
    const svc=isMovie?'RADARR':'SONARR'
    const idField=isMovie?'tmdbId':'tvdbId'
    const arr=makeArr(svc,config[svcKey])
    const [titles,folders,profiles]=await Promise.all([
      arr(serviceType+'/lookup?term='+encodeURIComponent(searchTerm)),
      arr('rootfolder'),
      arr('qualityprofile')
    ])
    check(folders.length&&profiles.length,'Configure a root folder and quality profile in '+svc)
    const seen=new Set()
    const matches=[]
    for(const t of titles){
      const extId=t[idField]
      if(!extId||seen.has(extId)) continue
      seen.add(extId)
      matches.push({
        type:serviceType,
        id:extId,
        title:t.title,
        year:t.year||null,
        inLibrary:Boolean(t.id&&t.id>0)
      })
    }
    return {
      matches,
      roots:folders.map(f=>f.path),
      profiles:profiles.map(({id:profileId,name})=>({id:profileId,name}))
    }
  }

  if(action==='search'){
    if(type==='movie'||type==='series'){
      check(typeof term==='string'&&term.trim(),'Enter a title')
      return searchService(type,term)
    }
    check(!type||type==='auto','Choose a media type')
    const configured=[]
    if(config.radarr.url&&config.radarr.apiKey) configured.push('movie')
    if(config.sonarr.url&&config.sonarr.apiKey) configured.push('series')
    check(configured.length,'Configure Radarr or Sonarr in Settings')

    let searchTerm=typeof term==='string'?term.trim():''
    let resolvedHint=hint==='movie'||hint==='series'?hint:undefined
    let resolvedYear=Number.isInteger(year)?year:undefined
    let parsedMeta
    const lookupOverrides={}
    const preferredIds={}

    const rawName=typeof magnet==='string'?extractMagnetName(magnet):''
    if(rawName&&!searchTerm){
      const parseSettled=await Promise.allSettled(
        configured.map(t=>{
          const svcKey=t==='movie'?'radarr':'sonarr'
          const svc=t==='movie'?'RADARR':'SONARR'
          return makeArr(svc,config[svcKey])('parse?title='+encodeURIComponent(rawName))
        })
      )
      const parseResults={}
      for(let i=0;i<configured.length;i++){
        if(parseSettled[i].status==='fulfilled') parseResults[configured[i]]=parseSettled[i].value
      }

      const sonarrRes=parseResults.series
      const ep=sonarrRes?.parsedEpisodeInfo
      const sonarrMatchedSeries=sonarrRes?.series
      const sonarrTitle=(sonarrMatchedSeries?.title||ep?.seriesTitleInfo?.titleWithoutYear||ep?.seriesTitle||'').trim()
      const sonarrYear=(sonarrMatchedSeries?.year||ep?.seriesTitleInfo?.year||0)||undefined
      const sonarrTvdbId=sonarrMatchedSeries?.tvdbId||undefined
      const hasSonarrParse=Boolean(sonarrMatchedSeries||(ep&&sonarrTitle))

      const radarrRes=parseResults.movie
      const mv=radarrRes?.parsedMovieInfo
      const radarrMatchedMovie=radarrRes?.movie
      const radarrTitle=(radarrMatchedMovie?.title||mv?.primaryMovieTitle||mv?.movieTitles?.[0]||'').trim()
      const radarrYear=(radarrMatchedMovie?.year||mv?.year||0)||undefined
      const radarrTmdbId=(radarrMatchedMovie?.tmdbId||mv?.tmdbId||0)||undefined
      const radarrImdbId=(radarrMatchedMovie?.imdbId||mv?.imdbId||'').trim()||undefined
      const hasRadarrParse=Boolean(radarrMatchedMovie||(mv&&(radarrTitle||radarrTmdbId||radarrImdbId)))

      const local=parseMagnet(magnet)

      if(hasSonarrParse){
        resolvedHint='series'
        searchTerm=sonarrTitle||local.term||''
        resolvedYear=sonarrYear??local.year
        if(sonarrTvdbId) preferredIds.series=sonarrTvdbId
        lookupOverrides.series=sonarrTitle||searchTerm
        lookupOverrides.movie=sonarrTitle||searchTerm
        parsedMeta={term:searchTerm,type:'series',...(resolvedYear?{year:resolvedYear}:{}),source:'arr'}
      }else if(hasRadarrParse){
        resolvedHint=(radarrMatchedMovie||radarrYear||radarrTmdbId||radarrImdbId)?'movie':local.type
        searchTerm=radarrTitle||local.term||''
        resolvedYear=radarrYear??local.year
        if(radarrTmdbId){
          preferredIds.movie=radarrTmdbId
          lookupOverrides.movie='tmdb:'+radarrTmdbId
        }else if(radarrImdbId){
          lookupOverrides.movie='imdb:'+radarrImdbId
        }else if(radarrTitle){
          lookupOverrides.movie=radarrTitle
        }
        lookupOverrides.series=searchTerm
        parsedMeta={term:searchTerm,...(resolvedHint?{type:resolvedHint}:{}),...(resolvedYear?{year:resolvedYear}:{}),source:'arr'}
      }else{
        searchTerm=local.term||''
        resolvedHint=local.type
        resolvedYear=local.year
        if(searchTerm){
          parsedMeta={term:searchTerm,...(resolvedHint?{type:resolvedHint}:{}),...(resolvedYear?{year:resolvedYear}:{}),source:'local'}
        }
      }
    }

    check(searchTerm,'Enter a title')
    if(resolvedHint&&configured.includes(resolvedHint)){
      configured.sort((a,b)=>(a===resolvedHint?-1:b===resolvedHint?1:0))
    }
    const settled=await Promise.allSettled(configured.map(t=>searchService(t,lookupOverrides[t]||searchTerm)))
    const services={}
    const matches=[]
    const warnings=[]
    let firstError
    for(let i=0;i<configured.length;i++){
      const serviceType=configured[i]
      const outcome=settled[i]
      if(outcome.status==='fulfilled'){
        const {matches:svcMatches,roots,profiles}=outcome.value
        services[serviceType]={roots,profiles}
        const prefId=preferredIds[serviceType]
        const rank=m=>(prefId&&m.id===prefId?0:resolvedYear!==undefined&&m.year===resolvedYear?1:2)
        const ordered=(prefId||resolvedYear!==undefined)
          ? [...svcMatches].sort((a,b)=>rank(a)-rank(b))
          : svcMatches
        matches.push(...ordered)
      }else{
        if(!firstError) firstError=outcome.reason
        const msg=outcome.reason instanceof Error?outcome.reason.message:String(outcome.reason)
        warnings.push(msg)
      }
    }
    if(Object.keys(services).length===0) throw firstError
    return {
      matches,
      services,
      ...(parsedMeta?{parsed:parsedMeta}:{}),
      ...(warnings.length?{warnings}:{})
    }
  }

  const movie=type==='movie'
  check(movie||type==='series','Choose a media type')
  const svcKey=movie?'radarr':'sonarr'
  const service=movie?'RADARR':'SONARR'
  const field=movie?'tmdbId':'tvdbId'
  const arr=makeArr(service,config[svcKey])

  check(Number.isInteger(id)&&id>0,'Search again and select a valid match')
  check(typeof root==='string'&&typeof profile==='number','Search again and select a valid match')
  const normalizedMagnet=normalizeMagnet(magnet)
  check(normalizedMagnet,'Invalid magnet link')

  const lookupTerm=(movie?'tmdb:':'tvdb:')+id
  const [titles,folders,profiles]=await Promise.all([
    arr(type+'/lookup?term='+encodeURIComponent(lookupTerm)),
    arr('rootfolder'),
    arr('qualityprofile')
  ])
  check(folders.length&&profiles.length,'Configure a root folder and quality profile in '+service)
  const title=titles.find(t=>t[field]===id)
  check(title&&folders.some(f=>f.path===root)&&profiles.some(p=>p.id===profile),'Search again and select a valid match')

  const qb=await qbit(config.qbit)
  try{
    const category=config[svcKey].category||svcKey
    const categories=await parseJson('QBIT',await qb('categories'))
    check(categories&&Object.hasOwn(categories,category),'Create the qBittorrent category '+category+' first')
    const existing=await arr(`${type}?${field}=${encodeURIComponent(id)}`)
    const exists=Array.isArray(existing)&&existing.some(t=>t[field]===id)
    if(!exists){
      const data={
        ...title,
        rootFolderPath:root,
        qualityProfileId:profile,
        monitored:true,
        addOptions:movie?{searchForMovie:false}:{monitor:'all',searchForMissingEpisodes:false}
      }
      if(!movie){
        data.seasonFolder=true
        data.seasons=title.seasons?.map(s=>({...s,monitored:s.seasonNumber!==0}))
      }
      await arr(type,data)
    }
    const message=title.title+(exists?' already in ':' added to ')+service+'. '
    try{
      const body=new FormData()
      body.set('urls',normalizedMagnet)
      body.set('category',category)
      const addRes=await qb('add',body)
      const addText=(await addRes.text()).trim()
      check(isQbitAddAccepted(addRes.status,addText),'Magnet rejected',502)
      return message+'Submitted to qBittorrent.'
    }catch(error){
      if(error instanceof HttpError&&error.message.startsWith('QBIT HTTP 409')){
        throw new HttpError(409,message+'Already in qBittorrent (duplicate torrent).')
      }
      const status=error instanceof HttpError?error.status:502
      throw new HttpError(status,message+'Check qBittorrent before retrying. '+error.message)
    }
  }finally{
    await qb.logout()
  }
}

const files={
  '/':[join(import.meta.dirname,'index.html'),'text/html; charset=utf-8'],
  '/settings':[join(import.meta.dirname,'index.html'),'text/html; charset=utf-8'],
  '/main.css':[join(import.meta.dirname,'dist','main.css'),'text/css; charset=utf-8'],
  '/main.js':[join(import.meta.dirname,'dist','main.js'),'text/javascript; charset=utf-8']
}

function isAllowedHost(hostHeader,boundPort){
  if(!hostHeader) return false
  const extra=(process.env.ALLOWED_HOSTS||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean)
  if(extra.includes('*')) return true
  const normalized=hostHeader.toLowerCase()
  const allowed=new Set(['localhost:'+boundPort,'127.0.0.1:'+boundPort,...extra])
  if(boundPort===80){
    allowed.add('localhost')
    allowed.add('127.0.0.1')
  }
  return allowed.has(normalized)
}

export function createAppServer(port){
  const server=createServer(async(req,res)=>{
    try{
      const addr=server.address()
      const boundPort=port===0&&addr&&typeof addr==='object'?addr.port:port
      check(isAllowedHost(req.headers.host,boundPort),'Invalid host',403)
      const pathname=new URL(req.url||'/','http://127.0.0.1').pathname
      if(pathname==='/api'){
        check(req.method==='POST','Method not allowed',405)
        const mediaType=req.headers['content-type']?.split(';')[0].trim().toLowerCase()
        check(mediaType==='application/json','Unsupported media type',415)
        const origin=req.headers.origin
        check(origin==='http://'+req.headers.host||origin==='https://'+req.headers.host,'Invalid origin',403)
        const chunks=[]
        let bytes=0
        for await(const chunk of req){
          bytes+=chunk.length
          check(bytes<=MAX_BODY_BYTES,'Request too large',413)
          chunks.push(chunk)
        }
        let parsed
        try{
          parsed=JSON.parse(Buffer.concat(chunks).toString('utf8'))
        }catch{
          throw new HttpError(400,'Invalid JSON')
        }
        const result=await api(parsed)
        res.setHeader('Content-Type','application/json; charset=utf-8')
        res.end(JSON.stringify(result))
      }else{
        check(req.method==='GET'||req.method==='HEAD','Method not allowed',405)
        check(Object.hasOwn(files,pathname),'Unknown path',404)
        const [file,mime]=files[pathname]
        let content
        try{
          content=await readFile(file)
        }catch(err){
          if(err?.code==='ENOENT'){
            throw new HttpError(500,'Frontend bundle missing. Run npm run build.')
          }
          throw err
        }
        res.setHeader('Content-Type',mime)
        res.end(req.method==='HEAD'?undefined:content)
      }
    }catch(error){
      res.statusCode=error instanceof HttpError?error.status:500
      res.setHeader('Content-Type','application/json; charset=utf-8')
      res.end(JSON.stringify(error instanceof Error&&error.message?error.message:'Unexpected server error'))
    }
  })
  return server
}

if(import.meta.main){
  const port=parsePort(env.PORT)
  const host=env.HOST||'127.0.0.1'
  createAppServer(port).listen(port,host,()=>console.log(`http://${host}:${port}`))
}
