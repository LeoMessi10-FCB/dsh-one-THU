/** A local, offline replica of the two menu columns and the scrolling court list. */
export async function pingpong(ctx, day, demo = false, calendar = []) {
  const audit = { calls: [], taken: false, swapped: false, failNext: false, denied: false }
  const body = `
  ${calendar.length ? '<button>个人中心</button>' : '<button onclick="this.remove()">统一身份认证登录</button>'}<main></main>
  <script>
    const root = document.querySelector('main')
    function render(){
      if(location.hash.startsWith('#/reserveList')){
        root.innerHTML='<div class="date-item">今天</div><div style="height:120px;overflow-y:auto" class="sitePicture-container"></div>'
        const list=root.lastElementChild
        const days=${JSON.stringify(calendar)}
        let selected=days[0]
        for(const date of days){
          const button=document.createElement('button')
          button.textContent=date.slice(5).replace('-','.')
          button.className='date-item'
          button.onclick=()=>{
            if(date===selected)return
            selected=date
            list.replaceChildren()
            load(1)
          }
          root.insertBefore(button,list)
        }
        async function load(n){
          const r=await fetch('/venue/site/api/reserve/current/page?n='+n+(selected?'&date='+selected:''))
          const {data}=await r.json()
          for(const c of data.records)list.insertAdjacentHTML('beforeend','<section style="height:90px"><b>'+c.siteName+'</b><button onclick="fetch(\\'/never\\')">19:00~20:30</button></section>')
          if(n===1)list.onscroll=()=>{if(list.scrollTop+list.clientHeight>=list.scrollHeight-2){list.onscroll=null;load(2)}}
        }
        load(1)
        return
      }
      root.innerHTML='<button>场地预约</button><button id="gym">健身中心</button><button id="recovery">体能训练和康复中心</button><button id="training">训练、辅导课</button><div class="wrapper"><div class="box"><div class="list"><button class="text">网球</button><button class="text">乒乓球</button></div></div><div class="box"><div class="list"><button class="text">北体网球</button></div></div></div>'
      document.querySelector('#gym').onclick=()=>location.hash='/league?class=gym'
      document.querySelector('#recovery').onclick=()=>location.hash='/league?class=recovery'
      document.querySelector('#training').onclick=()=>location.hash='/type'
      if(location.hash.startsWith('#/type')){root.innerHTML='<h2>冰雪辅导课</h2>';return}
      if(location.hash.startsWith('#/league?class=recovery')){root.innerHTML='<h2>体能训练和康复中心</h2>';return}
      if(location.hash.startsWith('#/league')){
        root.innerHTML='<h2>健身中心</h2><button onclick="fetch(\\'/never\\')">确定</button>';return
      }
      const [net,table,target]=root.querySelectorAll('.text')
      net.onmouseenter=()=>{target.textContent='北体网球'}
      table.onmouseenter=()=>setTimeout(()=>{target.textContent='北体兵乓球'},180)
      target.onclick=()=>{if(target.textContent==='北体兵乓球') location.hash='/reserveList?uuid=table';else fetch('/never')}
    }
    window.onhashchange=render;render()
  </script>`
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    const html = (body) => route.fulfill({ contentType: 'text/html;charset=utf-8', body })
    if (url.hostname === 'info.tsinghua.edu.cn') return html('<a href="/logout">退出</a>')
    if (url.pathname === '/venue/') return html(body)
    audit.calls.push(url.pathname + url.search)
    if (url.pathname.endsWith('/scene/list')) {
      if (audit.denied) return route.fulfill({ status: 403, body: '' })
      return route.abort('failed')
    }
    if (url.pathname.endsWith('/current/page')) {
      const selected = url.searchParams.get('date') || day
      const second = url.searchParams.get('n') === '2'
      if (second && audit.failNext) return route.abort('failed')
      const records = Array.from({ length: second ? 7 : 9 }, (_, i) => {
        const n = i + (second ? 10 : 1)
        return {
          sceneUuid: 'table',
          uuid: 'court-' + n,
          siteName: '乒' + n,
          sessionVo: [
            ...(demo
              ? ['17:00', '20:30'].map((beginTime, i) => ({
                  beginDate: selected,
                  beginTime,
                  endTime: i ? '22:00' : '19:00',
                  uuid: 'demo-' + n + '-' + i,
                  sceneUseType: 'SPORT_GROUP',
                  reserveStatus: {
                    reserveStatus: (i ? [1, 5, 7, 11, 13, 14] : [2, 3, 4, 8, 12, 15]).includes(n) ? 'Y' : 'N',
                  },
                }))
              : []),
            {
              beginDate: selected,
              beginTime: '19:00:00',
              endTime: '20:30:00',
              uuid: 'session-' + n + (audit.swapped && n === 16 ? '-replacement' : ''),
              sceneUseType: 'SPORT_GROUP',
              reserveStatus: { reserveStatus: n === 2 || (n === 16 && !audit.taken) ? 'Y' : 'N' },
            },
          ],
        }
      })
      if (second && audit.conflict) {
        const sessions = records.at(-1).sessionVo
        sessions.push({ ...sessions.at(-1), reserveStatus: { reserveStatus: 'N' } })
      }
      return route.fulfill({ json: { code: 0, data: { total: 16, records } } })
    }
    return route.abort()
  })
  return audit
}
