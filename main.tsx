import {useState,useEffect,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {
  Theme,Container,Flex,Card,Heading,Text,Button,TextArea,TextField,
  Select,Badge,Callout,Separator,Link,Spinner
} from '@radix-ui/themes'
import {
  Magnet,FilmSlate,Television,ClipboardText,MagnifyingGlass,GearSix,Plus,
  CheckCircle,WarningCircle,ArrowLeft,FloppyDisk
} from '@phosphor-icons/react'
import {normalizeMagnet,extractMagnetName,parseMagnet} from './magnet.mjs'
import '@radix-ui/themes/styles.css'
import './style.css'

type MediaType='movie'|'series'
type ServiceKey='qbit'|'radarr'|'sonarr'
type Match={type:MediaType,id:number,title:string,year:number|null,inLibrary?:boolean}
type ServiceConfig={roots:string[],profiles:{id:number,name:string}[]}
type ParsedMeta={term?:string,type?:MediaType,year?:number,source:'arr'|'local'}
type Results={matches:Match[],services:Partial<Record<MediaType,ServiceConfig>>,parsed?:ParsedMeta,warnings?:string[]}

type PublicSettings={
  qbit:{url:string,username:string,hasPassword:boolean,configured:boolean}
  radarr:{url:string,category:string,hasApiKey:boolean,configured:boolean}
  sonarr:{url:string,category:string,hasApiKey:boolean,configured:boolean}
}

type TestResult={ok:boolean,message:string}

const SERVICE_LABEL:Record<MediaType,string>={movie:'Radarr',series:'Sonarr'}
const GROUP_LABEL:Record<MediaType,string>={movie:'Movies · Radarr',series:'TV Series · Sonarr'}

function matchKey(m:Match){
  return `${m.type}:${m.id}`
}

async function call(action:string,data={}){
  const response=await fetch('/api',{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action,...data})
  })
  const text=await response.text()
  let value:unknown
  try{
    value=text?JSON.parse(text):undefined
  }catch{
    value=undefined
  }
  if(!response.ok){
    const msg=typeof value==='string'&&value?value:text.trim()||response.statusText||'Request failed'
    throw Error(msg)
  }
  return value
}

function useSystemAppearance():'dark'|'light'{
  const query='(prefers-color-scheme: dark)'
  const [dark,setDark]=useState(()=>window.matchMedia(query).matches)
  useEffect(()=>{
    const media=window.matchMedia(query)
    const onChange=(event:MediaQueryListEvent)=>setDark(event.matches)
    media.addEventListener('change',onChange)
    return ()=>media.removeEventListener('change',onChange)
  },[])
  return dark?'dark':'light'
}

function SettingsView({onStatusChange}:{onStatusChange:(next:boolean[])=>void}){
  const [loading,setLoading]=useState(true)
  const [saving,setSaving]=useState(false)
  const [testingMap,setTestingMap]=useState<Partial<Record<ServiceKey,boolean>>>({})
  const [tests,setTests]=useState<Partial<Record<ServiceKey,TestResult>>>({})
  const [saveMessage,setSaveMessage]=useState<TestResult|null>(null)
  const checkSeqRef=useRef<Record<ServiceKey,number>>({qbit:0,radarr:0,sonarr:0})

  const [qbitUrl,setQbitUrl]=useState('')
  const [qbitUsername,setQbitUsername]=useState('')
  const [qbitPassword,setQbitPassword]=useState('')
  const [qbitHasPassword,setQbitHasPassword]=useState(false)
  const [qbitClearPassword,setQbitClearPassword]=useState(false)
  const [qbitConfigured,setQbitConfigured]=useState(false)

  const [radarrUrl,setRadarrUrl]=useState('')
  const [radarrApiKey,setRadarrApiKey]=useState('')
  const [radarrCategory,setRadarrCategory]=useState('radarr')
  const [radarrHasApiKey,setRadarrHasApiKey]=useState(false)
  const [radarrClearApiKey,setRadarrClearApiKey]=useState(false)
  const [radarrConfigured,setRadarrConfigured]=useState(false)

  const [sonarrUrl,setSonarrUrl]=useState('')
  const [sonarrApiKey,setSonarrApiKey]=useState('')
  const [sonarrCategory,setSonarrCategory]=useState('sonarr')
  const [sonarrHasApiKey,setSonarrHasApiKey]=useState(false)
  const [sonarrClearApiKey,setSonarrClearApiKey]=useState(false)
  const [sonarrConfigured,setSonarrConfigured]=useState(false)

  function applySettings(s:PublicSettings){
    setQbitUrl(s.qbit.url)
    setQbitUsername(s.qbit.username)
    setQbitPassword('')
    setQbitHasPassword(s.qbit.hasPassword)
    setQbitClearPassword(false)
    setQbitConfigured(s.qbit.configured)

    setRadarrUrl(s.radarr.url)
    setRadarrApiKey('')
    setRadarrCategory(s.radarr.category||'radarr')
    setRadarrHasApiKey(s.radarr.hasApiKey)
    setRadarrClearApiKey(false)
    setRadarrConfigured(s.radarr.configured)

    setSonarrUrl(s.sonarr.url)
    setSonarrApiKey('')
    setSonarrCategory(s.sonarr.category||'sonarr')
    setSonarrHasApiKey(s.sonarr.hasApiKey)
    setSonarrClearApiKey(false)
    setSonarrConfigured(s.sonarr.configured)
  }

  function clearServiceTest(service:ServiceKey){
    checkSeqRef.current[service]++
    setTestingMap(prev=>({...prev,[service]:false}))
    setTests(prev=>({...prev,[service]:undefined}))
  }

  async function runTest(service:ServiceKey,overrideConfig?:Record<string,string|undefined>){
    const seq=++checkSeqRef.current[service]
    setTestingMap(prev=>({...prev,[service]:true}))
    setTests(prev=>({...prev,[service]:undefined}))
    try{
      const payload=overrideConfig?{service,config:overrideConfig}:{service}
      const res=await call('testService',payload) as {ok:boolean,message:string}
      if(seq!==checkSeqRef.current[service]) return
      setTests(prev=>({...prev,[service]:{ok:true,message:res.message}}))
    }catch(err){
      if(seq!==checkSeqRef.current[service]) return
      setTests(prev=>({...prev,[service]:{ok:false,message:(err as Error).message}}))
    }finally{
      if(seq===checkSeqRef.current[service]){
        setTestingMap(prev=>({...prev,[service]:false}))
      }
    }
  }

  function checkConfigured(settings:PublicSettings){
    for(const svc of ['qbit','radarr','sonarr'] as const){
      if(settings[svc].configured){
        runTest(svc)
      }else{
        clearServiceTest(svc)
      }
    }
  }

  useEffect(()=>{
    let cancelled=false
    call('getSettings')
      .then(data=>{
        if(cancelled) return
        const s=data as PublicSettings
        applySettings(s)
        checkConfigured(s)
      })
      .catch(err=>{
        if(!cancelled) setSaveMessage({ok:false,message:(err as Error).message})
      })
      .finally(()=>{
        if(!cancelled) setLoading(false)
      })
    return ()=>{
      cancelled=true
      checkSeqRef.current.qbit++
      checkSeqRef.current.radarr++
      checkSeqRef.current.sonarr++
    }
  },[])

  async function testOne(service:ServiceKey){
    const config=service==='qbit'
      ? {url:qbitUrl,username:qbitUsername,password:qbitPassword}
      : service==='radarr'
        ? {url:radarrUrl,apiKey:radarrApiKey,category:radarrCategory}
        : {url:sonarrUrl,apiKey:sonarrApiKey,category:sonarrCategory}
    await runTest(service,config)
  }

  function renderServiceBadge(service:ServiceKey,configured:boolean){
    if(testingMap[service]){
      return <Badge color="gray" variant="soft"><Spinner size="1"/> Checking…</Badge>
    }
    const result=tests[service]
    if(result?.ok===true){
      return <Badge color="green" variant="soft"><CheckCircle size={13} weight="fill"/> Connected</Badge>
    }
    if(result?.ok===false){
      return <Badge color="red" variant="soft"><WarningCircle size={13} weight="fill"/> Unreachable</Badge>
    }
    return <Badge color="gray" variant="soft">{configured?'Configured':'Not configured'}</Badge>
  }

  async function saveAll(){
    setSaving(true)
    setSaveMessage(null)
    try{
      const settings={
        qbit:{
          url:qbitUrl,
          username:qbitUsername,
          ...(qbitClearPassword?{clearPassword:true}:qbitPassword?{password:qbitPassword}:{})
        },
        radarr:{
          url:radarrUrl,
          category:radarrCategory,
          ...(radarrClearApiKey?{clearApiKey:true}:radarrApiKey?{apiKey:radarrApiKey}:{})
        },
        sonarr:{
          url:sonarrUrl,
          category:sonarrCategory,
          ...(sonarrClearApiKey?{clearApiKey:true}:sonarrApiKey?{apiKey:sonarrApiKey}:{})
        }
      }
      const res=await call('saveSettings',{settings}) as {settings:PublicSettings,status:boolean[]}
      applySettings(res.settings)
      onStatusChange(res.status)
      setSaveMessage({ok:true,message:'Settings saved.'})
      checkConfigured(res.settings)
    }catch(err){
      setSaveMessage({ok:false,message:(err as Error).message})
    }finally{
      setSaving(false)
    }
  }

  const busy=loading||saving

  return (
    <Container size="2" px="4" py="7">
      <Flex direction="column" gap="2" mb="5">
        <Heading size="6">Settings</Heading>
        <Text size="2" color="gray">
          Configure qBittorrent, Radarr, and Sonarr. Changes take effect immediately without restarting.
        </Text>
      </Flex>

      <form onSubmit={e=>{e.preventDefault();saveAll()}}>
        <fieldset disabled={busy} className="form-fieldset">
          <Flex direction="column" gap="4">
            <Card size="3">
              <Flex direction="column" gap="3">
                <Flex align="center" justify="between" gap="2">
                  <Flex align="center" gap="2">
                    <Heading size="4">qBittorrent</Heading>
                    {renderServiceBadge('qbit',qbitConfigured)}
                  </Flex>
                  <Button type="button" size="1" variant="soft" color="gray" loading={Boolean(testingMap.qbit)} disabled={busy||Boolean(testingMap.qbit)} onClick={()=>testOne('qbit')}>
                    Test
                  </Button>
                </Flex>

                <Flex direction="column" gap="1">
                  <Text as="label" htmlFor="qbit-url" size="2" weight="medium">Web UI URL</Text>
                  <TextField.Root id="qbit-url" value={qbitUrl} onChange={e=>{clearServiceTest('qbit');setQbitUrl(e.target.value)}} placeholder="http://127.0.0.1:8080"/>
                </Flex>

                <Flex direction="column" gap="1">
                  <Text as="label" htmlFor="qbit-user" size="2" weight="medium">Username</Text>
                  <TextField.Root id="qbit-user" autoComplete="off" value={qbitUsername} onChange={e=>{clearServiceTest('qbit');setQbitUsername(e.target.value)}} placeholder="admin"/>
                </Flex>

                <Flex direction="column" gap="1">
                  <Flex align="center" justify="between">
                    <Text as="label" htmlFor="qbit-pass" size="2" weight="medium">Password</Text>
                    {qbitHasPassword&&!qbitClearPassword&&(
                      <Button type="button" size="1" variant="ghost" color="red" onClick={()=>{clearServiceTest('qbit');setQbitClearPassword(true);setQbitPassword('')}}>
                        Clear saved
                      </Button>
                    )}
                    {qbitClearPassword&&(
                      <Button type="button" size="1" variant="ghost" color="gray" onClick={()=>{clearServiceTest('qbit');setQbitClearPassword(false)}}>
                        Undo clear
                      </Button>
                    )}
                  </Flex>
                  <TextField.Root
                    id="qbit-pass"
                    type="password"
                    autoComplete="new-password"
                    value={qbitPassword}
                    disabled={busy||qbitClearPassword}
                    onChange={e=>{clearServiceTest('qbit');setQbitPassword(e.target.value)}}
                    placeholder={qbitClearPassword?'Will be cleared on save':qbitHasPassword?'Saved — leave blank to keep':'Enter password'}
                  />
                </Flex>

                {tests.qbit&&(
                  <Callout.Root color={tests.qbit.ok?'green':'red'} size="1" role="status">
                    <Callout.Icon>{tests.qbit.ok?<CheckCircle size={14} weight="fill"/>:<WarningCircle size={14} weight="fill"/>}</Callout.Icon>
                    <Callout.Text>{tests.qbit.message}</Callout.Text>
                  </Callout.Root>
                )}
              </Flex>
            </Card>

            <Card size="3">
              <Flex direction="column" gap="3">
                <Flex align="center" justify="between" gap="2">
                  <Flex align="center" gap="2">
                    <Heading size="4">Radarr</Heading>
                    {renderServiceBadge('radarr',radarrConfigured)}
                  </Flex>
                  <Button type="button" size="1" variant="soft" color="gray" loading={Boolean(testingMap.radarr)} disabled={busy||Boolean(testingMap.radarr)} onClick={()=>testOne('radarr')}>
                    Test
                  </Button>
                </Flex>

                <Flex direction="column" gap="1">
                  <Text as="label" htmlFor="radarr-url" size="2" weight="medium">URL</Text>
                  <TextField.Root id="radarr-url" value={radarrUrl} onChange={e=>{clearServiceTest('radarr');setRadarrUrl(e.target.value)}} placeholder="http://127.0.0.1:7878"/>
                </Flex>

                <Flex direction="column" gap="1">
                  <Flex align="center" justify="between">
                    <Text as="label" htmlFor="radarr-key" size="2" weight="medium">API key</Text>
                    {radarrHasApiKey&&!radarrClearApiKey&&(
                      <Button type="button" size="1" variant="ghost" color="red" onClick={()=>{clearServiceTest('radarr');setRadarrClearApiKey(true);setRadarrApiKey('')}}>
                        Clear saved
                      </Button>
                    )}
                    {radarrClearApiKey&&(
                      <Button type="button" size="1" variant="ghost" color="gray" onClick={()=>{clearServiceTest('radarr');setRadarrClearApiKey(false)}}>
                        Undo clear
                      </Button>
                    )}
                  </Flex>
                  <TextField.Root
                    id="radarr-key"
                    type="password"
                    autoComplete="off"
                    value={radarrApiKey}
                    disabled={busy||radarrClearApiKey}
                    onChange={e=>{clearServiceTest('radarr');setRadarrApiKey(e.target.value)}}
                    placeholder={radarrClearApiKey?'Will be cleared on save':radarrHasApiKey?'Saved — leave blank to keep':'From Settings → General'}
                  />
                </Flex>

                <Flex direction="column" gap="1">
                  <Text as="label" htmlFor="radarr-cat" size="2" weight="medium">qBittorrent category</Text>
                  <TextField.Root id="radarr-cat" value={radarrCategory} onChange={e=>{clearServiceTest('radarr');setRadarrCategory(e.target.value)}} placeholder="radarr"/>
                </Flex>

                {tests.radarr&&(
                  <Callout.Root color={tests.radarr.ok?'green':'red'} size="1" role="status">
                    <Callout.Icon>{tests.radarr.ok?<CheckCircle size={14} weight="fill"/>:<WarningCircle size={14} weight="fill"/>}</Callout.Icon>
                    <Callout.Text>{tests.radarr.message}</Callout.Text>
                  </Callout.Root>
                )}
              </Flex>
            </Card>

            <Card size="3">
              <Flex direction="column" gap="3">
                <Flex align="center" justify="between" gap="2">
                  <Flex align="center" gap="2">
                    <Heading size="4">Sonarr</Heading>
                    {renderServiceBadge('sonarr',sonarrConfigured)}
                  </Flex>
                  <Button type="button" size="1" variant="soft" color="gray" loading={Boolean(testingMap.sonarr)} disabled={busy||Boolean(testingMap.sonarr)} onClick={()=>testOne('sonarr')}>
                    Test
                  </Button>
                </Flex>

                <Flex direction="column" gap="1">
                  <Text as="label" htmlFor="sonarr-url" size="2" weight="medium">URL</Text>
                  <TextField.Root id="sonarr-url" value={sonarrUrl} onChange={e=>{clearServiceTest('sonarr');setSonarrUrl(e.target.value)}} placeholder="http://127.0.0.1:8989"/>
                </Flex>

                <Flex direction="column" gap="1">
                  <Flex align="center" justify="between">
                    <Text as="label" htmlFor="sonarr-key" size="2" weight="medium">API key</Text>
                    {sonarrHasApiKey&&!sonarrClearApiKey&&(
                      <Button type="button" size="1" variant="ghost" color="red" onClick={()=>{clearServiceTest('sonarr');setSonarrClearApiKey(true);setSonarrApiKey('')}}>
                        Clear saved
                      </Button>
                    )}
                    {sonarrClearApiKey&&(
                      <Button type="button" size="1" variant="ghost" color="gray" onClick={()=>{clearServiceTest('sonarr');setSonarrClearApiKey(false)}}>
                        Undo clear
                      </Button>
                    )}
                  </Flex>
                  <TextField.Root
                    id="sonarr-key"
                    type="password"
                    autoComplete="off"
                    value={sonarrApiKey}
                    disabled={busy||sonarrClearApiKey}
                    onChange={e=>{clearServiceTest('sonarr');setSonarrApiKey(e.target.value)}}
                    placeholder={sonarrClearApiKey?'Will be cleared on save':sonarrHasApiKey?'Saved — leave blank to keep':'From Settings → General'}
                  />
                </Flex>

                <Flex direction="column" gap="1">
                  <Text as="label" htmlFor="sonarr-cat" size="2" weight="medium">qBittorrent category</Text>
                  <TextField.Root id="sonarr-cat" value={sonarrCategory} onChange={e=>{clearServiceTest('sonarr');setSonarrCategory(e.target.value)}} placeholder="sonarr"/>
                </Flex>

                {tests.sonarr&&(
                  <Callout.Root color={tests.sonarr.ok?'green':'red'} size="1" role="status">
                    <Callout.Icon>{tests.sonarr.ok?<CheckCircle size={14} weight="fill"/>:<WarningCircle size={14} weight="fill"/>}</Callout.Icon>
                    <Callout.Text>{tests.sonarr.message}</Callout.Text>
                  </Callout.Root>
                )}
              </Flex>
            </Card>

            {saveMessage&&(
              <Callout.Root color={saveMessage.ok?'green':'red'} size="2" role="status">
                <Callout.Icon>{saveMessage.ok?<CheckCircle size={16} weight="fill"/>:<WarningCircle size={16} weight="fill"/>}</Callout.Icon>
                <Callout.Text>{saveMessage.message}</Callout.Text>
              </Callout.Root>
            )}

            <Button type="submit" size="3" highContrast disabled={busy} loading={saving} style={{width:'100%'}}>
              <FloppyDisk size={16}/>
              Save settings
            </Button>
          </Flex>
        </fieldset>
      </form>

      <Text as="p" size="2" color="gray" align="center" mt="4">
        Stored on the server in config.json (owner-only permissions). Secrets are never sent back to the browser.
      </Text>
    </Container>
  )
}

function App(){
  const appearance=useSystemAppearance()
  const [route,setRoute]=useState(()=>window.location.pathname==='/settings'?'/settings':'/')
  const [status,setStatus]=useState<boolean[]>([])
  const [magnet,setMagnet]=useState('')
  const [term,setTerm]=useState('')
  const [results,setResults]=useState<Results>()
  const [selectedKey,setSelectedKey]=useState('')
  const [selectedRoot,setSelectedRoot]=useState('')
  const [selectedProfile,setSelectedProfile]=useState('')
  const [searching,setSearching]=useState(false)
  const [submitting,setSubmitting]=useState(false)
  const [noNameHint,setNoNameHint]=useState(false)
  const [message,setMessage]=useState('')
  const [success,setSuccess]=useState(false)

  const searchSeqRef=useRef(0)
  const debounceRef=useRef<number|undefined>(undefined)

  const selectedMatch=results?.matches.find(m=>matchKey(m)===selectedKey)
  const selectedConfig=selectedMatch?results?.services[selectedMatch.type]:undefined
  const selectedService=selectedMatch?SERVICE_LABEL[selectedMatch.type]:''

  function navigate(path:'/'|'/settings'){
    if(window.location.pathname!==path){
      window.history.pushState({},'',path)
    }
    setRoute(path)
  }

  useEffect(()=>{
    const onPop=()=>setRoute(window.location.pathname==='/settings'?'/settings':'/')
    window.addEventListener('popstate',onPop)
    call('status')
      .then(v=>setStatus(v as boolean[]))
      .catch(e=>setMessage((e as Error).message))
    return ()=>{
      window.removeEventListener('popstate',onPop)
      if(debounceRef.current!==undefined) window.clearTimeout(debounceRef.current)
    }
  },[])

  function reset(){
    setResults(undefined)
    setSelectedKey('')
    setSelectedRoot('')
    setSelectedProfile('')
    setNoNameHint(false)
    setMessage('')
    setSuccess(false)
  }

  function applyConfigFor(data:Results,type:MediaType,keepCurrent:boolean){
    const cfg=data.services[type]
    if(!cfg){
      setSelectedRoot('')
      setSelectedProfile('')
      return
    }
    setSelectedRoot(prev=>keepCurrent&&cfg.roots.includes(prev)?prev:(cfg.roots[0]||''))
    setSelectedProfile(prev=>{
      if(keepCurrent&&cfg.profiles.some(p=>String(p.id)===prev)) return prev
      return cfg.profiles[0]?String(cfg.profiles[0].id):''
    })
  }

  async function runSearch(input:{magnet?:string,term?:string}){
    const searchTerm=input.term?.trim()
    const magnetUri=input.magnet
    if(!magnetUri&&!searchTerm){
      setMessage('Enter a title or paste a named magnet.')
      setSuccess(false)
      return
    }
    const seq=++searchSeqRef.current
    setSearching(true)
    setMessage('')
    setSuccess(false)
    try{
      const payload:{type:'auto',magnet?:string,term?:string}={type:'auto'}
      if(magnetUri) payload.magnet=magnetUri
      else if(searchTerm) payload.term=searchTerm
      const data=await call('search',payload) as Results
      if(seq!==searchSeqRef.current) return
      if(data.parsed?.term) setTerm(data.parsed.term)
      if(data.matches.length){
        const first=data.matches[0]
        setResults(data)
        setSelectedKey(matchKey(first))
        applyConfigFor(data,first.type,false)
      }else{
        setResults(undefined)
        setSelectedKey('')
        setSelectedRoot('')
        setSelectedProfile('')
        setMessage('No matching movie or TV series found. Try adjusting the title.')
      }
    }catch(e){
      if(seq!==searchSeqRef.current) return
      setResults(undefined)
      setSelectedKey('')
      setSuccess(false)
      setMessage((e as Error).message)
    }finally{
      if(seq===searchSeqRef.current) setSearching(false)
    }
  }

  function onMagnetChange(value:string,immediate=false){
    if(debounceRef.current!==undefined){
      window.clearTimeout(debounceRef.current)
      debounceRef.current=undefined
    }
    searchSeqRef.current++
    setSearching(false)
    reset()
    setMagnet(value)
    const rawName=extractMagnetName(value)
    const normalized=normalizeMagnet(value)
    const preview=parseMagnet(value)
    if(preview.term) setTerm(preview.term)
    if(rawName){
      setNoNameHint(false)
      if(normalized){
        if(immediate){
          runSearch({magnet:normalized})
        }else{
          debounceRef.current=window.setTimeout(()=>{
            debounceRef.current=undefined
            runSearch({magnet:normalized})
          },300)
        }
      }
    }else if(normalized){
      setNoNameHint(true)
    }
  }

  function onSelectMatch(key:string){
    setSelectedKey(key)
    if(!results) return
    const match=results.matches.find(m=>matchKey(m)===key)
    if(match) applyConfigFor(results,match.type,true)
  }

  async function pasteClipboard(){
    try{
      onMagnetChange((await navigator.clipboard.readText()).trim(),true)
    }catch{
      reset()
      setMessage('Clipboard unavailable. Paste directly into the magnet field.')
    }
  }

  async function submit(){
    if(debounceRef.current!==undefined){
      window.clearTimeout(debounceRef.current)
      debounceRef.current=undefined
    }
    if(selectedMatch){
      const normalized=normalizeMagnet(magnet)
      if(!normalized){
        setSuccess(false)
        setMessage('Enter a valid magnet link.')
        return
      }
      setSubmitting(true)
      setMessage('')
      setSuccess(false)
      try{
        const response=await call('add',{
          type:selectedMatch.type,
          magnet:normalized,
          id:selectedMatch.id,
          profile:Number(selectedProfile),
          root:selectedRoot
        })
        setMagnet('')
        setTerm('')
        reset()
        setMessage(String(response))
        setSuccess(true)
      }catch(e){
        setSuccess(false)
        setMessage((e as Error).message)
      }finally{
        setSubmitting(false)
      }
    }else{
      await runSearch({term})
    }
  }

  const groupOrder:MediaType[]=[]
  if(results){
    const firstType=results.matches[0]?.type
    if(firstType) groupOrder.push(firstType)
    const other:MediaType=firstType==='movie'?'series':'movie'
    if(results.matches.some(m=>m.type===other)) groupOrder.push(other)
  }

  const busy=submitting
  const needsSetup=status.length>0&&status.includes(false)

  return (
    <Theme appearance={appearance} accentColor="gray" grayColor="slate" radius="medium">
      <header className="app-header">
        <Container size="2" px="4" py="3">
          <Flex align="center" justify="between">
            <button type="button" className="brand-button" onClick={()=>navigate('/')}>
              <Magnet size={20}/>
              <Text size="4" weight="bold">Magnet Deck</Text>
            </button>
            {route==='/settings'?(
              <Button variant="soft" color="gray" onClick={()=>navigate('/')}>
                <ArrowLeft size={16}/>
                Back
              </Button>
            ):(
              <Button variant="soft" color="gray" onClick={()=>navigate('/settings')}>
                <GearSix size={16}/>
                Settings
                {needsSetup&&<Badge color="red" variant="soft" size="1">Setup</Badge>}
              </Button>
            )}
          </Flex>
        </Container>
      </header>

      {route==='/settings'?(
        <SettingsView onStatusChange={setStatus}/>
      ):(
        <Container size="2" px="4" py="7">
          <Flex direction="column" gap="2" mb="5">
            <Heading size="6">Add a magnet</Heading>
            <Text size="2" color="gray">
              Paste a magnet link to find the matching movie or TV series and send it to qBittorrent.
            </Text>
          </Flex>

          <Card size="3">
            <form onSubmit={e=>{e.preventDefault();submit()}}>
              <fieldset disabled={busy} className="form-fieldset">
                <Flex direction="column" gap="4">
                  <Flex direction="column" gap="2">
                    <Flex align="center" justify="between">
                      <Text as="label" htmlFor="link" size="2" weight="medium">Magnet link</Text>
                      <Button type="button" size="1" variant="soft" color="gray" disabled={busy} onClick={pasteClipboard}>
                        <ClipboardText size={14}/>
                        Paste
                      </Button>
                    </Flex>
                    <TextArea
                      id="link"
                      className="magnet-input"
                      required
                      rows={3}
                      disabled={busy}
                      value={magnet}
                      placeholder="magnet:?xt=urn:btih:…"
                      onPaste={e=>{
                        const pasted=e.clipboardData.getData('text')
                        if(pasted){
                          e.preventDefault()
                          onMagnetChange(pasted.trim(),true)
                        }
                      }}
                      onChange={e=>onMagnetChange(e.target.value,false)}
                    />
                  </Flex>

                  <Flex direction="column" gap="2">
                    <Text as="label" htmlFor="title" size="2" weight="medium">Title</Text>
                    <Flex gap="2" align="center">
                      <TextField.Root
                        id="title"
                        required
                        disabled={busy}
                        style={{flex:1}}
                        value={term}
                        onChange={e=>{
                          if(debounceRef.current!==undefined){
                            window.clearTimeout(debounceRef.current)
                            debounceRef.current=undefined
                          }
                          searchSeqRef.current++
                          setSearching(false)
                          reset()
                          setTerm(e.target.value)
                        }}
                        placeholder="Auto-filled from magnet, or enter a title"
                      >
                        <TextField.Slot>
                          <MagnifyingGlass size={15}/>
                        </TextField.Slot>
                      </TextField.Root>
                      <Button
                        type="button"
                        variant="soft"
                        color="gray"
                        loading={searching}
                        disabled={busy||searching||!term.trim()}
                        onClick={()=>{
                          runSearch({term})
                        }}
                      >
                        Find
                      </Button>
                    </Flex>
                    {noNameHint&&(
                      <Text size="1" color="gray">
                        This magnet has no display name — enter a title above to search Radarr &amp; Sonarr.
                      </Text>
                    )}
                  </Flex>

                  {searching&&(
                    <Text size="2" color="gray">Searching Radarr &amp; Sonarr…</Text>
                  )}

                  {results&&selectedMatch&&selectedConfig&&<>
                    <Separator size="4"/>
                    <Flex direction="column" gap="2">
                      <Flex align="center" justify="between">
                        <Text size="2" weight="medium" id="match-label">Detected match</Text>
                        <Badge variant="soft" color="gray">
                          {selectedMatch.type==='movie'?<FilmSlate size={12}/>:<Television size={12}/>}
                          {selectedMatch.type==='movie'?'Movie':'TV series'} · {selectedService}
                        </Badge>
                      </Flex>
                      <Select.Root value={selectedKey} onValueChange={onSelectMatch} disabled={busy}>
                        <Select.Trigger placeholder="Select a title" aria-labelledby="match-label" style={{width:'100%'}}/>
                        <Select.Content position="popper">
                          {groupOrder.map((groupType,gi)=>(
                            <div key={groupType}>
                              {gi>0&&<Select.Separator/>}
                              <Select.Group>
                                <Select.Label>{GROUP_LABEL[groupType]}</Select.Label>
                                {results.matches.filter(m=>m.type===groupType).map(t=>(
                                  <Select.Item key={matchKey(t)} value={matchKey(t)}>
                                    {t.title}{t.year?` (${t.year})`:''}{t.inLibrary?' · In library':''}
                                  </Select.Item>
                                ))}
                              </Select.Group>
                            </div>
                          ))}
                        </Select.Content>
                      </Select.Root>
                    </Flex>

                    <Flex direction="column" gap="2">
                      <Text size="2" weight="medium" id="root-label">Root folder</Text>
                      <Select.Root value={selectedRoot} onValueChange={setSelectedRoot} disabled={busy}>
                        <Select.Trigger aria-labelledby="root-label" style={{width:'100%'}}/>
                        <Select.Content position="popper">
                          {selectedConfig.roots.map(r=>(
                            <Select.Item key={r} value={r}>{r}</Select.Item>
                          ))}
                        </Select.Content>
                      </Select.Root>
                    </Flex>

                    <Flex direction="column" gap="2">
                      <Text size="2" weight="medium" id="profile-label">Quality profile</Text>
                      <Select.Root value={selectedProfile} onValueChange={setSelectedProfile} disabled={busy}>
                        <Select.Trigger aria-labelledby="profile-label" style={{width:'100%'}}/>
                        <Select.Content position="popper">
                          {selectedConfig.profiles.map(p=>(
                            <Select.Item key={p.id} value={String(p.id)}>{p.name}</Select.Item>
                          ))}
                        </Select.Content>
                      </Select.Root>
                    </Flex>

                    {results.warnings&&results.warnings.length>0&&(
                      <Text size="1" color="amber">
                        Partial results: {results.warnings.join(' · ')}
                      </Text>
                    )}
                  </>}

                  {message&&(
                    <Callout.Root color={success?'green':'red'} size="2" role="status">
                      <Callout.Icon>
                        {success?<CheckCircle size={16} weight="fill"/>:<WarningCircle size={16} weight="fill"/>}
                      </Callout.Icon>
                      <Callout.Text>{message}</Callout.Text>
                    </Callout.Root>
                  )}

                  <Button type="submit" size="3" highContrast disabled={busy||searching} loading={submitting} style={{width:'100%'}}>
                    {selectedMatch?(
                      <><Plus size={16}/>Add to {selectedService} &amp; qBittorrent</>
                    ):(
                      'Find movie or TV show'
                    )}
                  </Button>
                </Flex>
              </fieldset>
            </form>
          </Card>

          {needsSetup&&(
            <Text as="p" size="2" color="gray" align="center" mt="4">
              Missing credentials?{' '}
              <Link href="/settings" onClick={e=>{e.preventDefault();navigate('/settings')}}>
                Open Settings
              </Link>
              {' '}to configure your services.
            </Text>
          )}
        </Container>
      )}
    </Theme>
  )
}

createRoot(document.getElementById('root')!).render(<App/>)
