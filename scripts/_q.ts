import { openDb } from "./node-db";
const db = openDb("data/local.db", false);
const q = (s: string) => db.raw.prepare(s).all();
console.log(q("select source, ok, ads_found, new_ads, warnings, error from source_runs"));
console.log(q("select status, count(*) n, sum(compatible) comp from properties group by status"));
console.log(q("select count(*) n from (select property_id from ads group by property_id having count(distinct source)>1)"));
console.log(q("select category, count(*) n from properties where compatible=1 group by category"));
console.log(q("select id, score, price, city, json_extract(analysis,'$.summary') s from properties where compatible=1 order by score desc limit 25"));
console.log(q("select json_extract(value,'$.key') k, json_extract(value,'$.status') st, count(*) n from properties, json_each(json_extract(analysis,'$.criteria')) where price<=300000 and city is not null group by k, st order by k"));
