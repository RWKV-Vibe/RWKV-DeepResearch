import {diagram,segmentColors,type Chart} from "../renderer/charts.js";
import PptxGenJS from "pptxgenjs";
import { chromium } from "playwright";
import { existsSync,readFileSync } from "node:fs";
import { planningFileName } from "../storage/run-store.js";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const isEditablePptxExportAvailable = () => true;
export const isPptxExportAvailable = () => true;

// Retain the browser's layout, but emit native PowerPoint objects.
export async function exportPptx({outputDir,totalPages}: {outputDir:string;totalPages:number}) {
  const path = join(outputDir,"deck.pptx");
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({viewport:{width:1280,height:720},javaScriptEnabled:false});
    for(let n=1;n<=totalPages;n++){
      const file = join(outputDir,"slides","slide-"+String(n).padStart(2,"0")+".html");
      await page.goto(pathToFileURL(file).href);
      const layout = await page.evaluate(()=>{
        function hex(value:string){
          return (value.match(/\d+/g)||[]).slice(0,3).map(v=>Number(v).toString(16).padStart(2,"0")).join("");
        }
        const nodes = Array.from(document.body.querySelectorAll<HTMLElement>("div,h1,h2,h3,p,li,span,strong,section,article,blockquote,td,th,small,b"));
        const boxes = nodes.map(el=>{
          const r=el.getBoundingClientRect(), s=getComputedStyle(el);
          const zoom=el.offsetWidth?r.width/el.offsetWidth:1;
          const inline=Array.from(el.children).every(child=>["BR","SPAN","B","STRONG","EM","I"].includes(child.tagName));
          const text=inline && !el.parentElement?.closest("h1,h2,h3,p,li,blockquote,td,th") ? el.innerText.trim() : "";
          const border=parseFloat(s.borderTopWidth);
          return {x:r.left/96,y:r.top/96,w:r.width/96,h:r.height/96,
            color:hex(s.color),bold:Number(s.fontWeight)>=600,fontSize:parseFloat(s.fontSize)*zoom*.72,
            text,center:s.textAlign==="center",border,stroke:hex(s.borderTopColor),
            fill:s.backgroundColor==="rgba(0, 0, 0, 0)"?"":hex(s.backgroundColor)};
        }).filter(r=>r.w>0&&r.h>0);
        const rings=Array.from(document.querySelectorAll("svg ellipse")).map(el=>{
          const r=el.closest("svg")!.getBoundingClientRect();
          const w=Number(el.getAttribute("rx"))*2,h=Number(el.getAttribute("ry"))*2;
          return {x:(r.left+(r.width-w)/2)/96,y:(r.top+(r.height-h)/2)/96,w:w/96,h:h/96,
            rotate:Number(el.getAttribute("transform")?.match(/rotate\(([\d.]+)/)?.[1]||0),
            color:hex(getComputedStyle(el).stroke)};
        });
        const image=document.querySelector<HTMLImageElement>("img[data-echart]");
        const rect=image?.getBoundingClientRect();
        const chart=image&&rect?{data:image.dataset.echart!,x:rect.x/96,y:rect.y/96,w:rect.width/96,h:rect.height/96}:null;
        return {boxes,rings,chart,bg:hex(getComputedStyle(document.body).backgroundColor)};
      });
      const slide=pptx.addSlide();
      const fileNotes=join(outputDir,"planning",planningFileName(n));
      if(existsSync(fileNotes)){
        const notes=JSON.parse(readFileSync(fileNotes,"utf8")).speakerNotes;
        if(typeof notes==="string" && notes.trim())slide.addNotes(notes);
      }
      slide.background={color:layout.bg||"FFFFFF"};
      for(const {x,y,w,h,text,color,bold,fontSize,center,border,stroke,fill} of layout.boxes){
        if(fill)slide.addShape(pptx.ShapeType.rect,{x,y,w,h,fill:{color:fill},line:{transparency:100}});
        if(border)slide.addShape(pptx.ShapeType.line,{x,y,w,h:0,line:{color:stroke,width:border*.75}});
        if(text)slide.addText(text,{x,y,w,h,color,bold,fontSize,fontFace:"Microsoft YaHei",margin:0,
          paraSpaceAfter:0,align:center?"center":"left",valign:"middle",fit:"shrink",breakLine:false});
      }
      if(layout.chart){
        const {data,x,y,w,h}=layout.chart;
        const chart:Chart=JSON.parse(Buffer.from(data,"base64").toString());
        const ink=chart.ink.slice(1),accent=chart.accent.slice(1),background=chart.background.slice(1);
        slide.addShape(pptx.ShapeType.roundRect,{x,y,w,h,fill:{color:background},line:{transparency:100}});
        if(chart.kind==="donut"&&chart.values){
          slide.addChart(pptx.ChartType.doughnut,[{name:chart.caption,labels:chart.labels,values:chart.values}],
            {x,y,w,h,holeSize:58,chartColors:segmentColors.map(c=>c.slice(1)),showValue:true,dataLabelColor:ink,
             showLegend:true,legendPos:"r",legendColor:ink,legendFontSize:12,showTitle:false,dataLabelFormatCode:'0"%"'});
        }else if(chart.values){
          const groups=chart.series??[{name:chart.caption,values:chart.values}];
          const multi=groups.length>1;
          slide.addChart(chart.kind==="line"?pptx.ChartType.line:pptx.ChartType.bar,
            groups.map(g=>({...g,labels:chart.labels})),
            {x,y,w,h,barDir:"col",catAxisLabelColor:ink,valAxisLabelColor:ink,chartColors:[accent,...segmentColors.slice(1).map(c=>c.slice(1))],showValue:true,dataLabelColor:ink,dataLabelFontBold:true,dataLabelFontSize:multi?9:12,showLegend:multi,legendColor:ink,legendPos:"t",legendFontSize:11,showTitle:false,catAxisLabelFontSize:12,valAxisLabelFontSize:11,dataLabelFormatCode:(chart.lowerBound?'">"':'')+(groups.every(g=>g.values.every(Number.isInteger))?'0"':'0.##"')+chart.unit+'"'});
        }else{
          const {edges,boxes}=diagram(chart);
          for(const e of edges)slide.addShape(pptx.ShapeType.line,{x:x+e.x1*w/560,y:y+Math.min(e.y1,e.y2)*h/380,w:(e.x2-e.x1)*w/560,h:Math.abs(e.y2-e.y1)*h/380,flipV:e.y2<e.y1,line:{color:accent,width:2}});
          for(const b of boxes){
            const pos={x:x+b.x*w/560,y:y+b.y*h/380,w:b.width*w/560,h:b.height*h/380};
            slide.addShape(pptx.ShapeType.roundRect,{...pos,fill:{color:b.fill.slice(1)},line:{transparency:100}});
            slide.addText(b.name,{...pos,fontSize:14,fontFace:"Microsoft YaHei",bold:true,align:"center",margin:0,color:background,fit:"shrink"});
          }
        }
      }
      for(const {color,...r} of layout.rings)if(r.w&&r.h)slide.addShape(pptx.ShapeType.ellipse,{...r,fill:{color:"FFFFFF",transparency:100},line:{color:color||"38BDF8",width:1}});
    }
    await pptx.writeFile({fileName:path});
    return {success:true,path,mode:"editable",flags:[]};
  }catch(error){return {success:false,path,error:String(error)};}
  finally{await browser?.close();}
}
