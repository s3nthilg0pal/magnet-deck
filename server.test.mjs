import test from 'node:test'
import assert from 'node:assert/strict'
import {request as httpRequest} from 'node:http'
import {mkdtemp,rm,stat,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {api,createAppServer,HttpError} from './server.mjs'
import {normalizeMagnet,extractMagnetName,parseMagnet} from './magnet.mjs'

const VALID_HEX_BTIH='a'.repeat(40)
const VALID_BASE32_BTIH='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const VALID_BTMH='1220'+'f'.repeat(64)

function withEnv(t,overrides){
  const keys=[
    'QBIT_URL','QBIT_USERNAME','QBIT_PASSWORD',
    'RADARR_URL','RADARR_KEY','RADARR_CATEGORY',
    'SONARR_URL','SONARR_KEY','SONARR_CATEGORY',
    'CONFIG_PATH','ALLOWED_HOSTS'
  ]
  const saved=new Map(keys.map(k=>[k,process.env[k]]))
  for(const k of keys) delete process.env[k]
  process.env.CONFIG_PATH=join(tmpdir(),`magnet-deck-nonexistent-${process.pid}-${Math.random().toString(36).slice(2)}.json`)
  Object.assign(process.env,overrides)
  t.after(()=>{
    for(const [k,v] of saved){
      if(v===undefined) delete process.env[k]
      else process.env[k]=v
    }
  })
}

function rawHttp(port,{method='GET',path='/',headers={},body}={}){
  return new Promise((resolve,reject)=>{
    const req=httpRequest({hostname:'127.0.0.1',port,method,path,headers},res=>{
      const chunks=[]
      res.on('data',c=>chunks.push(c))
      res.on('end',()=>resolve({
        status:res.statusCode,
        headers:res.headers,
        body:Buffer.concat(chunks).toString('utf8')
      }))
    })
    req.on('error',reject)
    if(body!==undefined) req.write(body)
    req.end()
  })
}

test('normalizeMagnet handles valid hashes, spaces, and rejects invalid/injected input',()=>{
  const hex=`magnet:?xt=urn:btih:${VALID_HEX_BTIH}`
  assert.equal(normalizeMagnet(`  ${hex}  `),hex)
  assert.equal(normalizeMagnet(`magnet:?xt=urn:btih:${VALID_BASE32_BTIH}`),`magnet:?xt=urn:btih:${VALID_BASE32_BTIH}`)
  assert.equal(normalizeMagnet(`magnet:?xt=urn:btmh:${VALID_BTMH}`),`magnet:?xt=urn:btmh:${VALID_BTMH}`)
  assert.equal(
    normalizeMagnet(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=Example Movie 2024`),
    `magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=Example%20Movie%202024`
  )
  assert.equal(normalizeMagnet(`${hex}\nmagnet:?xt=urn:btih:${'b'.repeat(40)}`),null)
  assert.equal(normalizeMagnet(`${hex}\r\nmagnet:?xt=urn:btih:${'b'.repeat(40)}`),null)
  assert.equal(normalizeMagnet(`${hex}\r\n`),hex)
  assert.equal(normalizeMagnet(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}\u0000`),null)
  assert.equal(normalizeMagnet('https://example.com/?xt=urn:btih:'+VALID_HEX_BTIH),null)
  assert.equal(normalizeMagnet('magnet:?dn=NoHash'),null)
  assert.equal(normalizeMagnet('invalid'),null)
  assert.equal(normalizeMagnet(null),null)
})

test('parseMagnet preserves tricky titles, handles tracker query strings, and omits empty dn',()=>{
  assert.deepEqual(parseMagnet(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}`),{})
  assert.deepEqual(
    parseMagnet(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&tr=udp://tracker.example.com:80/announce?foo=bar&dn=Example.Show.S02E01.1080p.WEB-DL`),
    {type:'series',term:'Example Show'}
  )
  assert.deepEqual(
    parseMagnet(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=1917.2019.1080p.BluRay`),
    {type:'movie',term:'1917',year:2019}
  )
  assert.deepEqual(
    parseMagnet(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=2001.A.Space.Odyssey.1968.2160p.REMUX`),
    {type:'movie',term:'2001 A Space Odyssey',year:1968}
  )
  assert.deepEqual(
    parseMagnet(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=Season.of.the.Witch.2011.1080p`),
    {type:'movie',term:'Season of the Witch',year:2011}
  )
  assert.deepEqual(
    parseMagnet(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=Some.Show.1x04.HDTV`),
    {type:'series',term:'Some Show'}
  )
  assert.deepEqual(
    parseMagnet(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=Some.Show.Season 2.Complete`),
    {type:'series',term:'Some Show'}
  )
  assert.deepEqual(
    parseMagnet(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=[SubsPlease] Frieren - 01 (1080p)`),
    {type:'series',term:'Frieren'}
  )
  assert.deepEqual(
    parseMagnet(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=[REC] 2007 1080p`),
    {type:'movie',term:'[REC]',year:2007}
  )
  assert.deepEqual(
    parseMagnet(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=Severance`),
    {term:'Severance'}
  )
})

test('extractMagnetName supports dn, kt fallback, and unnamed magnets',()=>{
  assert.equal(extractMagnetName(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=My.Movie.2024`),'My.Movie.2024')
  assert.equal(extractMagnetName(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&kt=Some+Keyword+Title`),'Some Keyword Title')
  assert.equal(extractMagnetName(`magnet:?xt=urn:btih:${VALID_HEX_BTIH}`),'')
  assert.equal(extractMagnetName('invalid'),'')
})

test('api status and early validation without calling fetch',async t=>{
  withEnv(t,{QBIT_URL:'http://qb',QBIT_USERNAME:'u',QBIT_PASSWORD:'p',RADARR_URL:'http://r',RADARR_KEY:'k'})
  let calls=0
  t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('unexpected fetch')})

  assert.deepEqual(await api({action:'status'}),[true,true,false])
  await assert.rejects(api(null),/Invalid request body/)
  await assert.rejects(api([]),/Invalid request body/)
  await assert.rejects(api({action:'bogus',type:'movie'}),/Invalid action/)
  await assert.rejects(
    api({action:'add',type:'movie',id:123,root:'/media',profile:7,magnet:'invalid'}),
    /Invalid magnet/
  )
  assert.equal(calls,0)
})

for(const type of ['movie','series']) test(type+' submission, retry, direct lookup, cookies, and logout',async t=>{
  const service=type==='movie'?'RADARR':'SONARR'
  const field=type==='movie'?'tmdbId':'tvdbId'
  const prefix=type==='movie'?'tmdb:':'tvdb:'
  withEnv(t,{
    QBIT_URL:'http://qb/',
    QBIT_USERNAME:'user',
    QBIT_PASSWORD:'pass',
    [service+'_URL']:'http://arr/',
    [service+'_KEY']:'key',
    [service+'_CATEGORY']:service
  })
  const library=[]
  let rejected=true
  let logoutCalls=0
  const lookupTerms=[]
  const existQueries=[]
  const title={
    title:'Example',
    year:0,
    [field]:123,
    ...(type==='series'?{seasons:[{seasonNumber:0,monitored:true},{seasonNumber:1,monitored:false}]}:{})
  }
  const dupTitle={...title,id:99}
  const rawMagnet=`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=Example Release`
  const expectedMagnet=`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=Example%20Release`

  t.mock.method(globalThis,'fetch',async(url,{body,headers,method})=>{
    const parsed=new URL(url)
    const path=parsed.pathname
    if(path.startsWith('/api/v3/')) assert.equal(headers['X-Api-Key'],'key')
    switch(path){
      case '/api/v3/rootfolder':return Response.json([{path:'/media'}])
      case '/api/v3/qualityprofile':return Response.json([{id:7,name:'HD'}])
      case '/api/v3/'+type+'/lookup':
        lookupTerms.push(parsed.searchParams.get('term'))
        return Response.json([dupTitle,title])
      case '/api/v3/'+type:
        if(method==='POST'){
          library.push(JSON.parse(body))
          return Response.json(library[library.length-1])
        }
        existQueries.push(parsed.searchParams.get(field))
        return Response.json(library.filter(item=>String(item[field])===parsed.searchParams.get(field)))
      case '/api/v2/auth/login':{
        const resHeaders=new Headers()
        resHeaders.append('Set-Cookie','PROXY=abc; Path=/')
        resHeaders.append('Set-Cookie','SID=test; Path=/; HttpOnly')
        return new Response('Ok.',{headers:resHeaders})
      }
      case '/api/v2/auth/logout':
        assert.equal(headers.Cookie,'PROXY=abc; SID=test')
        logoutCalls++
        return new Response('')
      case '/api/v2/torrents/categories':
        assert.equal(headers.Cookie,'PROXY=abc; SID=test')
        return Response.json({[service]:{}})
      case '/api/v2/torrents/add':
        assert.equal(headers.Cookie,'PROXY=abc; SID=test')
        assert.equal(body.get('category'),service)
        assert.equal(body.get('urls'),expectedMagnet)
        return new Response(rejected?'Fails.':'Ok.')
      default:throw Error(path)
    }
  })

  const searchRes=await api({action:'search',type,term:'Example'})
  assert.deepEqual(searchRes.matches,[{type,id:123,title:'Example',year:null,inLibrary:true}])
  assert.deepEqual(lookupTerms,['Example'])

  const addInput={type,action:'add',id:123,profile:7,root:'/media',magnet:rawMagnet}
  await assert.rejects(api(addInput),/Magnet rejected/)
  assert.equal(lookupTerms[1],prefix+'123')
  assert.deepEqual(existQueries,['123'])
  assert.equal(library.length,1)
  assert.equal(library[0].qualityProfileId,7)
  if(type==='series'){
    assert.equal(library[0].seasonFolder,true)
    assert.deepEqual(library[0].seasons,[{seasonNumber:0,monitored:false},{seasonNumber:1,monitored:true}])
  }
  assert.equal(logoutCalls,1)

  rejected=false
  assert.match(await api(addInput),/already in .*Submitted/)
  assert.equal(library.length,1)
  assert.equal(logoutCalls,2)
})

test('api auto-search queries configured managers, orders by hint/year, and handles partial failures',async t=>{
  withEnv(t,{
    RADARR_URL:'http://radarr',RADARR_KEY:'rkey',
    SONARR_URL:'http://sonarr',SONARR_KEY:'skey'
  })
  t.mock.method(globalThis,'fetch',async url=>{
    const parsed=new URL(url)
    if(parsed.hostname==='radarr'){
      if(parsed.pathname==='/api/v3/movie/lookup') return Response.json([
        {tmdbId:1,title:'Dune',year:1984},
        {tmdbId:2,title:'Dune',year:2021}
      ])
      if(parsed.pathname==='/api/v3/rootfolder') return Response.json([{path:'/movies'}])
      if(parsed.pathname==='/api/v3/qualityprofile') return Response.json([{id:10,name:'4K'}])
    }
    if(parsed.hostname==='sonarr'){
      if(parsed.pathname==='/api/v3/series/lookup') return Response.json([
        {tvdbId:9,title:'Dune: Prophecy',year:2024}
      ])
      if(parsed.pathname==='/api/v3/rootfolder') return Response.json([{path:'/tv'}])
      if(parsed.pathname==='/api/v3/qualityprofile') return Response.json([{id:20,name:'HD'}])
    }
    throw Error(url)
  })

  const both=await api({action:'search',term:'Dune',hint:'movie',year:2021})
  assert.deepEqual(both.matches.map(m=>`${m.type}:${m.id}:${m.year}`),['movie:2:2021','movie:1:1984','series:9:2024'])
  assert.deepEqual(both.services.movie.roots,['/movies'])
  assert.deepEqual(both.services.series.roots,['/tv'])
  assert.equal(both.warnings,undefined)

  const seriesFirst=await api({action:'search',type:'auto',term:'Dune',hint:'series'})
  assert.equal(seriesFirst.matches[0].type,'series')

  // Partial failure: Radarr fails, Sonarr succeeds
  t.mock.method(globalThis,'fetch',async url=>{
    const parsed=new URL(url)
    if(parsed.hostname==='radarr') return Response.json({message:'Down'},{status:503})
    if(parsed.hostname==='sonarr'){
      if(parsed.pathname==='/api/v3/series/lookup') return Response.json([{tvdbId:9,title:'Dune: Prophecy',year:2024}])
      if(parsed.pathname==='/api/v3/rootfolder') return Response.json([{path:'/tv'}])
      if(parsed.pathname==='/api/v3/qualityprofile') return Response.json([{id:20,name:'HD'}])
    }
    throw Error(url)
  })
  const partial=await api({action:'search',type:'auto',term:'Dune'})
  assert.equal(partial.matches.length,1)
  assert.equal(partial.matches[0].type,'series')
  assert.equal(partial.warnings.length,1)
  assert.match(partial.warnings[0],/RADARR HTTP 503 Down/)

  // Both fail -> throws
  t.mock.method(globalThis,'fetch',async()=>Response.json({message:'Offline'},{status:500}))
  await assert.rejects(api({action:'search',type:'auto',term:'Dune'}),/HTTP 500 Offline/)
})

test('api auto-search supports single configured manager and rejects when none configured',async t=>{
  withEnv(t,{SONARR_URL:'http://sonarr',SONARR_KEY:'skey'})
  t.mock.method(globalThis,'fetch',async url=>{
    const path=new URL(url).pathname
    if(path==='/api/v3/series/lookup') return Response.json([{tvdbId:42,title:'Severance',year:2022}])
    if(path==='/api/v3/rootfolder') return Response.json([{path:'/tv'}])
    if(path==='/api/v3/qualityprofile') return Response.json([{id:2,name:'HD'}])
    throw Error(url)
  })
  const res=await api({action:'search',type:'auto',term:'Severance'})
  assert.deepEqual(res.matches,[{type:'series',id:42,title:'Severance',year:2022,inLibrary:false}])
  assert.equal(res.services.movie,undefined)
  assert.deepEqual(res.services.series.roots,['/tv'])

  delete process.env.SONARR_URL
  delete process.env.SONARR_KEY
  await assert.rejects(api({action:'search',type:'auto',term:'Severance'}),/Configure Radarr or Sonarr/)
})

test('api magnet search uses Sonarr/Radarr /parse with local fallback',async t=>{
  withEnv(t,{
    RADARR_URL:'http://radarr',RADARR_KEY:'rkey',
    SONARR_URL:'http://sonarr',SONARR_KEY:'skey'
  })

  // 1. TV release parsed by Sonarr /parse takes precedence over noisy Radarr /parse
  const seenLookups=[]
  t.mock.method(globalThis,'fetch',async url=>{
    const parsed=new URL(url)
    if(parsed.hostname==='sonarr'){
      if(parsed.pathname==='/api/v3/parse'){
        return Response.json({
          parsedEpisodeInfo:{seriesTitle:'Severance',seriesTitleInfo:{titleWithoutYear:'Severance',year:2022}},
          series:{tvdbId:42,title:'Severance',year:2022}
        })
      }
      if(parsed.pathname==='/api/v3/series/lookup'){
        seenLookups.push(`sonarr:${parsed.searchParams.get('term')}`)
        return Response.json([
          {tvdbId:99,title:'Severance Special',year:2023},
          {tvdbId:42,title:'Severance',year:2022}
        ])
      }
      if(parsed.pathname==='/api/v3/rootfolder') return Response.json([{path:'/tv'}])
      if(parsed.pathname==='/api/v3/qualityprofile') return Response.json([{id:2,name:'HD'}])
    }
    if(parsed.hostname==='radarr'){
      if(parsed.pathname==='/api/v3/parse'){
        return Response.json({parsedMovieInfo:{primaryMovieTitle:'Severance S02E01',year:0}})
      }
      if(parsed.pathname==='/api/v3/movie/lookup'){
        seenLookups.push(`radarr:${parsed.searchParams.get('term')}`)
        return Response.json([{tmdbId:7,title:'Severance',year:2006}])
      }
      if(parsed.pathname==='/api/v3/rootfolder') return Response.json([{path:'/movies'}])
      if(parsed.pathname==='/api/v3/qualityprofile') return Response.json([{id:1,name:'4K'}])
    }
    throw Error(url)
  })
  const tvRes=await api({
    action:'search',type:'auto',
    magnet:`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=Severance.S02E01.2160p.ATVP.WEB-DL`
  })
  assert.deepEqual(tvRes.parsed,{term:'Severance',type:'series',year:2022,source:'arr'})
  assert.equal(tvRes.matches[0].type,'series')
  assert.equal(tvRes.matches[0].id,42)
  assert.ok(seenLookups.includes('sonarr:Severance'))
  assert.ok(seenLookups.includes('radarr:Severance'))

  // 2. Movie release parsed by Radarr /parse with tmdbId uses direct tmdb: lookup
  const movieLookups=[]
  t.mock.method(globalThis,'fetch',async url=>{
    const parsed=new URL(url)
    if(parsed.hostname==='sonarr'){
      if(parsed.pathname==='/api/v3/parse') return Response.json({parsedEpisodeInfo:null})
      if(parsed.pathname==='/api/v3/series/lookup'){
        movieLookups.push(`sonarr:${parsed.searchParams.get('term')}`)
        return Response.json([{tvdbId:9,title:'Dune: Prophecy',year:2024}])
      }
      if(parsed.pathname==='/api/v3/rootfolder') return Response.json([{path:'/tv'}])
      if(parsed.pathname==='/api/v3/qualityprofile') return Response.json([{id:2,name:'HD'}])
    }
    if(parsed.hostname==='radarr'){
      if(parsed.pathname==='/api/v3/parse'){
        return Response.json({parsedMovieInfo:{primaryMovieTitle:'Dune',year:2021,tmdbId:438631}})
      }
      if(parsed.pathname==='/api/v3/movie/lookup'){
        movieLookups.push(`radarr:${parsed.searchParams.get('term')}`)
        return Response.json([{tmdbId:438631,title:'Dune',year:2021}])
      }
      if(parsed.pathname==='/api/v3/rootfolder') return Response.json([{path:'/movies'}])
      if(parsed.pathname==='/api/v3/qualityprofile') return Response.json([{id:1,name:'4K'}])
    }
    throw Error(url)
  })
  const mvRes=await api({
    action:'search',type:'auto',
    magnet:`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=Dune.2021.{tmdb-438631}.2160p.REMUX`
  })
  assert.deepEqual(mvRes.parsed,{term:'Dune',type:'movie',year:2021,source:'arr'})
  assert.equal(mvRes.matches[0].type,'movie')
  assert.equal(mvRes.matches[0].id,438631)
  assert.ok(movieLookups.includes('radarr:tmdb:438631'))
  assert.ok(movieLookups.includes('sonarr:Dune'))

  // 3. Both /parse calls fail -> falls back to local parseMagnet
  t.mock.method(globalThis,'fetch',async url=>{
    const parsed=new URL(url)
    if(parsed.pathname==='/api/v3/parse') return Response.json({message:'Boom'},{status:500})
    if(parsed.pathname==='/api/v3/movie/lookup') return Response.json([{tmdbId:55,title:'Alien',year:1979}])
    if(parsed.pathname==='/api/v3/series/lookup') return Response.json([])
    if(parsed.pathname==='/api/v3/rootfolder') return Response.json([{path:'/media'}])
    if(parsed.pathname==='/api/v3/qualityprofile') return Response.json([{id:1,name:'HD'}])
    throw Error(url)
  })
  const fallbackRes=await api({
    action:'search',type:'auto',
    magnet:`magnet:?xt=urn:btih:${VALID_HEX_BTIH}&dn=Alien.1979.1080p.BluRay`
  })
  assert.deepEqual(fallbackRes.parsed,{term:'Alien',type:'movie',year:1979,source:'local'})
  assert.equal(fallbackRes.matches[0].id,55)

  // 4. Hash-only magnet without term rejects
  await assert.rejects(
    api({action:'search',type:'auto',magnet:`magnet:?xt=urn:btih:${VALID_HEX_BTIH}`}),
    /Enter a title/
  )
})

test('api upstream error handling (object message, invalid JSON, timeout, missing category)',async t=>{
  withEnv(t,{
    QBIT_URL:'http://qb',QBIT_USERNAME:'u',QBIT_PASSWORD:'p',
    RADARR_URL:'http://arr',RADARR_KEY:'k',RADARR_CATEGORY:'radarr'
  })

  t.mock.method(globalThis,'fetch',async url=>{
    const path=new URL(url).pathname
    if(path==='/api/v3/movie/lookup') return Response.json({message:'Unauthorized'},{status:401})
    return Response.json([])
  })
  await assert.rejects(api({action:'search',type:'movie',term:'Test'}),err=>{
    assert.ok(err instanceof HttpError)
    assert.equal(err.status,502)
    assert.match(err.message,/RADARR HTTP 401 Unauthorized/)
    return true
  })

  t.mock.method(globalThis,'fetch',async()=>new Response('<html>oops</html>',{headers:{'Content-Type':'text/html'}}))
  await assert.rejects(api({action:'search',type:'movie',term:'Test'}),err=>{
    assert.ok(err instanceof HttpError)
    assert.equal(err.status,502)
    assert.match(err.message,/invalid JSON/)
    return true
  })

  t.mock.method(globalThis,'fetch',async()=>{
    const err=new Error('timed out')
    err.name='TimeoutError'
    throw err
  })
  await assert.rejects(api({action:'search',type:'movie',term:'Test'}),err=>{
    assert.ok(err instanceof HttpError)
    assert.equal(err.status,504)
    assert.match(err.message,/timed out/)
    return true
  })

  let loggedOut=false
  t.mock.method(globalThis,'fetch',async url=>{
    const path=new URL(url).pathname
    if(path==='/api/v3/rootfolder') return Response.json([{path:'/media'}])
    if(path==='/api/v3/qualityprofile') return Response.json([{id:1,name:'HD'}])
    if(path==='/api/v3/movie/lookup') return Response.json([{tmdbId:5,title:'Movie'}])
    if(path==='/api/v2/auth/login') return new Response('Ok.',{headers:{'Set-Cookie':'SID=1; Path=/'}})
    if(path==='/api/v2/torrents/categories') return Response.json({})
    if(path==='/api/v2/auth/logout'){loggedOut=true;return new Response('')}
    throw Error(path)
  })
  await assert.rejects(
    api({action:'add',type:'movie',id:5,root:'/media',profile:1,magnet:`magnet:?xt=urn:btih:${VALID_HEX_BTIH}`}),
    /Create the qBittorrent category radarr first/
  )
  assert.equal(loggedOut,true)
})

test('settings save/load persists config.json with 0600, masks secrets, preserves/clears secrets, and overrides env',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'magnet-deck-cfg-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const cfgPath=join(dir,'config.json')
  withEnv(t,{
    CONFIG_PATH:cfgPath,
    RADARR_URL:'http://env-radarr:7878',
    RADARR_KEY:'env-key'
  })

  // Initial view reflects env fallback without leaking raw key
  const initial=await api({action:'getSettings'})
  assert.equal(initial.radarr.url,'http://env-radarr:7878')
  assert.equal(initial.radarr.hasApiKey,true)
  assert.equal('apiKey' in initial.radarr,false)
  assert.equal(initial.radarr.configured,true)

  // Rejects invalid URL scheme
  await assert.rejects(
    api({action:'saveSettings',settings:{qbit:{url:'ftp://bad'}}}),
    /must start with http/
  )

  // Save overrides env and writes 0600 file
  const saved1=await api({
    action:'saveSettings',
    settings:{
      qbit:{url:'http://127.0.0.1:8080/',username:'admin',password:'secret-pass'},
      radarr:{url:'http://127.0.0.1:7878/',apiKey:'radarr-key-1',category:'movies'},
      sonarr:{url:'',category:'tv'}
    }
  })
  assert.deepEqual(saved1.status,[true,true,false])
  assert.equal(saved1.settings.qbit.url,'http://127.0.0.1:8080')
  assert.equal(saved1.settings.qbit.hasPassword,true)
  assert.equal('password' in saved1.settings.qbit,false)
  assert.equal(saved1.settings.radarr.category,'movies')
  const mode=(await stat(cfgPath)).mode&0o777
  assert.equal(mode,0o600)
  const disk=JSON.parse(await readFile(cfgPath,'utf8'))
  assert.equal(disk.qbit.password,'secret-pass')
  assert.equal(disk.radarr.apiKey,'radarr-key-1')

  // Updating URL with blank password/apiKey preserves existing secrets
  const saved2=await api({
    action:'saveSettings',
    settings:{
      qbit:{url:'http://127.0.0.1:9090',username:'admin',password:''},
      radarr:{url:'http://127.0.0.1:7878',apiKey:''}
    }
  })
  assert.equal(saved2.settings.qbit.hasPassword,true)
  assert.equal(saved2.settings.radarr.hasApiKey,true)
  const disk2=JSON.parse(await readFile(cfgPath,'utf8'))
  assert.equal(disk2.qbit.password,'secret-pass')
  assert.equal(disk2.radarr.apiKey,'radarr-key-1')

  // Explicit clearApiKey clears secret, clearing URL clears password
  const saved3=await api({
    action:'saveSettings',
    settings:{
      qbit:{url:''},
      radarr:{clearApiKey:true}
    }
  })
  assert.deepEqual(saved3.status,[false,false,false])
  assert.equal(saved3.settings.qbit.hasPassword,false)
  assert.equal(saved3.settings.radarr.hasApiKey,false)
})

test('testService verifies qBittorrent and Radarr/Sonarr connectivity with unsaved overrides',async t=>{
  withEnv(t,{
    RADARR_URL:'http://saved-radarr',RADARR_KEY:'saved-key',RADARR_CATEGORY:'radarr',
    QBIT_URL:'http://saved-qb',QBIT_USERNAME:'admin',QBIT_PASSWORD:'pw'
  })
  let qbitLoggedOut=false
  t.mock.method(globalThis,'fetch',async(url,{headers})=>{
    const parsed=new URL(url)
    if(parsed.hostname==='saved-qb'){
      if(parsed.pathname==='/api/v2/auth/login') return new Response('Ok.',{headers:{'Set-Cookie':'SID=1; Path=/'}})
      if(parsed.pathname==='/api/v2/torrents/categories') return Response.json({other:{}})
      if(parsed.pathname==='/api/v2/auth/logout'){qbitLoggedOut=true;return new Response('')}
    }
    if(parsed.hostname==='override-radarr'){
      assert.equal(headers['X-Api-Key'],'saved-key')
      if(parsed.pathname==='/api/v3/system/status') return Response.json({version:'5.10.0'})
      if(parsed.pathname==='/api/v3/rootfolder') return Response.json([{path:'/movies'}])
      if(parsed.pathname==='/api/v3/qualityprofile') return Response.json([{id:1,name:'HD'},{id:2,name:'4K'}])
    }
    throw Error(url)
  })

  const qbRes=await api({action:'testService',service:'qbit',config:{}})
  assert.equal(qbRes.ok,true)
  assert.match(qbRes.message,/1 category.*Missing categories: radarr/)
  assert.equal(qbitLoggedOut,true)

  const arrRes=await api({action:'testService',service:'radarr',config:{url:'http://override-radarr',apiKey:''}})
  assert.equal(arrRes.ok,true)
  assert.match(arrRes.message,/Radarr v5\.10\.0 \(1 root folder, 2 profiles\)/)
})

test('HTTP server validates routes, headers, sizes, and JSON responses',async t=>{
  withEnv(t,{QBIT_URL:'http://qb',QBIT_USERNAME:'u',QBIT_PASSWORD:'p'})
  const server=createAppServer(0)
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const {port}=server.address()
  const host=`127.0.0.1:${port}`
  const origin=`http://${host}`

  const home=await rawHttp(port,{path:'/'})
  assert.equal(home.status,200)
  assert.match(home.headers['content-type'],/text\/html/)

  const homeQuery=await rawHttp(port,{path:'/?foo=bar'})
  assert.equal(homeQuery.status,200)

  const settingsPage=await rawHttp(port,{path:'/settings'})
  assert.equal(settingsPage.status,200)
  assert.match(settingsPage.headers['content-type'],/text\/html/)

  const head=await rawHttp(port,{method:'HEAD',path:'/'})
  assert.equal(head.status,200)
  assert.equal(head.body,'')

  const missing=await rawHttp(port,{path:'/favicon.ico'})
  assert.equal(missing.status,404)
  assert.match(missing.headers['content-type'],/application\/json/)

  const postStatic=await rawHttp(port,{method:'POST',path:'/'})
  assert.equal(postStatic.status,405)

  const badHost=await rawHttp(port,{method:'POST',path:'/api',headers:{Host:'evil.example','Content-Type':'application/json',Origin:'http://evil.example'},body:'{}'})
  assert.equal(badHost.status,403)

  const badOrigin=await rawHttp(port,{method:'POST',path:'/api',headers:{Host:host,'Content-Type':'application/json',Origin:'http://other.example'},body:'{}'})
  assert.equal(badOrigin.status,403)

  const badType=await rawHttp(port,{method:'POST',path:'/api',headers:{Host:host,'Content-Type':'text/plain',Origin:origin},body:'{}'})
  assert.equal(badType.status,415)

  const tooBig=await rawHttp(port,{method:'POST',path:'/api',headers:{Host:host,'Content-Type':'application/json',Origin:origin},body:'x'.repeat(70000)})
  assert.equal(tooBig.status,413)

  const badJson=await rawHttp(port,{method:'POST',path:'/api',headers:{Host:host,'Content-Type':'application/json',Origin:origin},body:'{'})
  assert.equal(badJson.status,400)
  assert.equal(JSON.parse(badJson.body),'Invalid JSON')

  const nullJson=await rawHttp(port,{method:'POST',path:'/api',headers:{Host:host,'Content-Type':'application/json',Origin:origin},body:'null'})
  assert.equal(nullJson.status,400)
  assert.equal(JSON.parse(nullJson.body),'Invalid request body')

  const ok=await rawHttp(port,{method:'POST',path:'/api',headers:{Host:host,'Content-Type':'application/json; charset=utf-8',Origin:origin},body:JSON.stringify({action:'status'})})
  assert.equal(ok.status,200)
  assert.deepEqual(JSON.parse(ok.body),[true,false,false])

  process.env.ALLOWED_HOSTS='deck.example.com'
  const proxied=await rawHttp(port,{method:'POST',path:'/api',headers:{Host:'deck.example.com','Content-Type':'application/json',Origin:'https://deck.example.com'},body:JSON.stringify({action:'status'})})
  assert.equal(proxied.status,200)
  assert.deepEqual(JSON.parse(proxied.body),[true,false,false])
})

test('qBittorrent 5.2+ HTTP 204 responses work for login and magnet add',async t=>{
  withEnv(t,{
    RADARR_URL:'http://radarr',RADARR_KEY:'key',RADARR_CATEGORY:'radarr',
    QBIT_URL:'http://qbit',QBIT_USERNAME:'admin',QBIT_PASSWORD:'pw'
  })
  const hash='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  t.mock.method(globalThis,'fetch',async(url,{headers})=>{
    const parsed=new URL(url)
    switch(parsed.pathname){
      case '/api/v2/auth/login':
        return new Response(null,{status:204,headers:{'Set-Cookie':'SID=qb52; Path=/; HttpOnly'}})
      case '/api/v2/auth/logout':
        assert.equal(headers.Cookie,'SID=qb52')
        return new Response(null,{status:204})
      case '/api/v2/torrents/categories':
        assert.equal(headers.Cookie,'SID=qb52')
        return Response.json({radarr:{}})
      case '/api/v2/torrents/add':
        assert.equal(headers.Cookie,'SID=qb52')
        return new Response(null,{status:204})
      case '/api/v3/movie/lookup':
        return Response.json([{tmdbId:99,title:'Demo',year:2025}])
      case '/api/v3/rootfolder':
        return Response.json([{path:'/movies'}])
      case '/api/v3/qualityprofile':
        return Response.json([{id:1,name:'HD'}])
      case '/api/v3/movie':
        return Response.json([{tmdbId:99,title:'Demo'}])
      default:
        throw Error(parsed.pathname)
    }
  })

  const testRes=await api({action:'testService',service:'qbit',config:{}})
  assert.equal(testRes.ok,true)
  assert.match(testRes.message,/Connected to qBittorrent \(1 category\)/)

  const addRes=await api({
    action:'add',
    type:'movie',
    id:99,
    profile:1,
    root:'/movies',
    magnet:`magnet:?xt=urn:btih:${hash}&dn=Demo`
  })
  assert.match(addRes,/Submitted to qBittorrent\./)
})

test('qBittorrent WebAPI 2.15 JSON add responses and 409 duplicates are handled accurately',async t=>{
  withEnv(t,{
    RADARR_URL:'http://radarr',RADARR_KEY:'key',RADARR_CATEGORY:'radarr',
    QBIT_URL:'http://qbit',QBIT_USERNAME:'admin',QBIT_PASSWORD:'pw'
  })
  const hash='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  let addMock=()=>Response.json({success_count:1,pending_count:0,failure_count:0,added_torrent_ids:['abc']})

  t.mock.method(globalThis,'fetch',async url=>{
    const parsed=new URL(url)
    switch(parsed.pathname){
      case '/api/v2/auth/login':
        return new Response(null,{status:204,headers:{'Set-Cookie':'SID=qb52; Path=/'}})
      case '/api/v2/auth/logout':
        return new Response(null,{status:204})
      case '/api/v2/torrents/categories':
        return Response.json({radarr:{}})
      case '/api/v2/torrents/add':
        return addMock()
      case '/api/v3/movie/lookup':
        return Response.json([{tmdbId:101,title:'MovieJSON',year:2026}])
      case '/api/v3/rootfolder':
        return Response.json([{path:'/movies'}])
      case '/api/v3/qualityprofile':
        return Response.json([{id:1,name:'HD'}])
      case '/api/v3/movie':
        return Response.json([{tmdbId:101,title:'MovieJSON'}])
      default:
        throw Error(parsed.pathname)
    }
  })

  const input={
    action:'add',
    type:'movie',
    id:101,
    profile:1,
    root:'/movies',
    magnet:`magnet:?xt=urn:btih:${hash}&dn=MovieJSON`
  }

  // 200 JSON success_count=1
  assert.match(await api(input),/Submitted to qBittorrent\./)

  // 202 JSON pending_count=1
  addMock=()=>Response.json({success_count:0,pending_count:1,failure_count:0},{status:202})
  assert.match(await api(input),/Submitted to qBittorrent\./)

  // 200 JSON failure_count=1 (0 added/pending)
  addMock=()=>Response.json({success_count:0,pending_count:0,failure_count:1})
  await assert.rejects(api(input),/Magnet rejected/)

  // 409 Conflict duplicate
  addMock=()=>new Response(null,{status:409})
  await assert.rejects(api(input),/Already in qBittorrent \(duplicate torrent\)\./)
})
