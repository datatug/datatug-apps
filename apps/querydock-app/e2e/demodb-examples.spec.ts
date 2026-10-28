import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const manifest = JSON.parse(readFileSync(resolve('apps/querydock-app/tools/demodb-examples.json'),'utf8')) as {datasets:Record<string,{catalogDigest:string;fixtureSha256:string;examples:{id:string;title:string;snapshotDigest:string;expected:{columns:string[];rowCount:number;rows:unknown[][];allRows:unknown[][]}}[]}>};
// QueryDock exports every cell quoted; retain embedded commas, quotes and newlines.
function exportedCsv(source:string):string[][] {
 const rows:string[][]=[], row:string[]=[];
 const cells=/"((?:[^"]|"")*)"(,|\r\n|\n|$)/g;
 let match:RegExpExecArray|null;
 while((match=cells.exec(source.replace(/^\uFEFF/u,'')))){row.push(match[1].replaceAll('""','"'));if(match[2]!==','){rows.push([...row]);row.length=0;}}
 return rows;
}
for (const [id,dataset] of Object.entries(manifest.datasets)) for (const example of dataset.examples) {
 test(`demodb ${id}: ${example.title} runs the pinned SQLite teaching input`,async ({page})=>{
  const path = `/sql/example/${dataset.catalogDigest}/${example.id}/${example.snapshotDigest}/`;
  const params = new URLSearchParams({returnTo:`https://${id}.demodb.dev/queries/`,sourceSha256:dataset.fixtureSha256});
  let workers=0; page.on('worker',()=>workers++);
  await page.goto(path+'?'+params);
  await expect(page.getByText('Ready to run. Nothing has run; your other drafts are preserved.',{exact:true})).toBeVisible();
  expect(workers).toBe(0); await expect(page.locator('.result-summary')).toHaveCount(0);
  await expect(page.locator('.demodb-source a')).toHaveAttribute('href',`https://${id}.demodb.dev/queries/`);
  await page.getByRole('button',{name:/^Run/}).click();
  await expect(page.locator('.result-summary')).toContainText(`${example.expected.rowCount} row`);
  await expect(page.locator('.result-summary')).toContainText('3.54.1');
  const options=page.getByText('Download options',{exact:true});
  if(await options.isVisible()) await options.click();
  const safe = page.locator('.csv-controls ion-checkbox');
  if(await safe.evaluate(element=>(element as HTMLElement & {checked:boolean}).checked)) await safe.click();
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:'Export CSV',exact:true}).click();
  const stream = await (await download).createReadStream();
  if(!stream)throw new Error('The engine result CSV was not readable.');
  const chunks:Buffer[]=[]; for await(const chunk of stream)chunks.push(Buffer.from(chunk));
  const [columns,...actual]=exportedCsv(Buffer.concat(chunks).toString('utf8'));
  expect(columns).toEqual(example.expected.columns);
  const expected=example.expected.allRows.map(row=>row.map(value=>value===null?'':String(value)));
  // These subsets return fewer rows than their LIMIT. Compare the complete multiset;
  // ordering within SQL ties is not an additional claim.
  expect(actual.map(row=>JSON.stringify(row)).sort()).toEqual(expected.map(row=>JSON.stringify(row)).sort());
  await page.reload(); await expect(page.locator('.result-summary')).toHaveCount(0);
 });
}
