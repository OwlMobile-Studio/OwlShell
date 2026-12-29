// The words that SQL is made of, for suggesting them. What is reserved was read
// from the servers themselves: a name that is one of these has to be quoted.
import type { SqlEngine } from "../../../../types/settings.ts";

const words = (s: string) => new Set(s.split(" "));
export const RESERVED: Record<SqlEngine, Set<string>> = {
  postgres: words(
  "all analyse analyze and any array as asc asymmetric authorization binary both case cast check collate collation column concurrently constraint create " +
  "cross current_catalog current_date current_role current_schema current_time current_timestamp current_user default deferrable desc distinct do else " +
  "end except false fetch for foreign freeze from full grant group having ilike in initially inner intersect into is isnull join lateral leading left " +
  "like limit localtime localtimestamp natural not notnull null offset on only or order outer overlaps placing primary references returning right select " +
  "session_user similar some symmetric system_user table tablesample then to trailing true union unique user using variadic verbose when where window " +
  "with"),
  // Of MariaDB and MySQL together.
  mariadb: words(
  "accessible add all alter analyze and as asc asensitive before between bigint binary blob both by call cascade case change char character check collate " +
  "column condition constraint continue conversion convert create cross cube cume_dist current_date current_path current_role current_time " +
  "current_timestamp current_user cursor database databases day_hour day_microsecond day_minute day_second dec decimal declare default delayed delete " +
  "delete_domain_id dense_rank desc describe deterministic distinct distinctrow div do_domain_ids double drop dual each else elseif empty enclosed " +
  "escaped except exists exit explain external false fetch first_value float float4 float8 for force foreign from fulltext function generated get grant " +
  "group grouping groups having high_priority hour_microsecond hour_minute hour_second if ignore ignore_domain_ids in index infile inner inout " +
  "insensitive insert int int1 int2 int3 int4 int8 integer intersect interval into io_after_gtids io_before_gtids is iterate join json_table key keys " +
  "kill lag last_value lateral lead leading leave left library like limit linear lines load localtime localtimestamp lock long longblob longtext loop " +
  "low_priority master_demote_to_replica master_demote_to_slave match maxvalue mediumblob mediumint mediumtext middleint minute_microsecond minute_second " +
  "mod modifies natural no_write_to_binlog not nth_value ntile null numeric of offset on optimize optimizer_costs option optionally or order out outer " +
  "outfile over page_checksum parse_vcol_expr partition percent_rank portion precision primary procedure purge qualify range rank read read_write reads " +
  "real recursive ref_system_id references regexp release rename repeat replace require resignal restrict return returning revoke right rlike row " +
  "row_number rows schema schemas second_microsecond select sensitive separator set show signal smallint spatial specific sql sql_after_gtids " +
  "sql_before_gtids sql_big_result sql_calc_found_rows sql_small_result sqlexception sqlstate sqlwarning ssl starting stats_auto_recalc stats_persistent " +
  "stats_sample_pages stored straight_join system table tablesample terminated then tinyblob tinyint tinytext to trailing trigger true undo union unique " +
  "unlock unsigned update usage use using utc_date utc_time utc_timestamp values varbinary varchar varcharacter varying vector virtual when where while " +
  "window with write xor year_month zerofill"),
};

// What can come where. `first`: a statement begins. `table`: behind a table.
// `value`: where a value is due. `after`: behind one.
const both = {
  first: "SELECT|INSERT INTO|UPDATE|DELETE FROM|WITH|CREATE TABLE|CREATE INDEX|CREATE VIEW|ALTER TABLE|DROP TABLE|TRUNCATE TABLE|EXPLAIN|BEGIN|COMMIT|ROLLBACK|SHOW|SET",
  table: "JOIN|LEFT JOIN|RIGHT JOIN|INNER JOIN|CROSS JOIN|ON|WHERE|GROUP BY|ORDER BY|HAVING|LIMIT|OFFSET|SET|VALUES|SELECT|UNION|UNION ALL|AS|USING",
  value: "NOT|NULL|TRUE|FALSE|CASE|EXISTS|DISTINCT|SELECT|INTERVAL|DEFAULT",
  after: "FROM|WHERE|AND|OR|IN|NOT IN|IS NULL|IS NOT NULL|LIKE|NOT LIKE|BETWEEN|AS|ASC|DESC|GROUP BY|ORDER BY|HAVING|LIMIT|OFFSET|JOIN|LEFT JOIN|WHEN|THEN|ELSE|END|UNION|UNION ALL|OVER|PARTITION BY|SET|VALUES|NULLS LAST",
};
const more: Record<SqlEngine, Partial<typeof both>> = {
  postgres: { first: "VALUES|VACUUM|ANALYZE|CREATE SCHEMA", table: "FULL JOIN|RETURNING|ON CONFLICT|LATERAL", after: "ILIKE|RETURNING|ON CONFLICT|FILTER|EXCEPT|INTERSECT|FULL JOIN|NULLS FIRST" },
  mariadb: { first: "REPLACE INTO|DESCRIBE|START TRANSACTION|USE", table: "STRAIGHT_JOIN|ON DUPLICATE KEY UPDATE|FORCE INDEX", after: "REGEXP|ON DUPLICATE KEY UPDATE|EXCEPT|INTERSECT|DIV" },
};
export const keywords = (e: SqlEngine, at: keyof typeof both): string[] => [both[at], more[e][at]].filter(x => x !== undefined).join("|").split("|");

// Each with what goes between its brackets, or what it is for.
const shared = "count: how many rows|sum: x|avg: x|min: x|max: x|coalesce: a, b, \u2026|nullif: a, b|greatest: a, b, \u2026|least: a, b, \u2026|lower: text|upper: text|trim: text|ltrim: text|rtrim: text|replace: text, from, to|" +
  "substring: text, from, length|left: text, n|right: text, n|lpad: text, length, fill|rpad: text, length, fill|concat: a, b, \u2026|concat_ws: between, a, b, \u2026|reverse: text|repeat: text, n|char_length: text|length: text|ascii: text|" +
  "abs: x|ceil: x|floor: x|round: x, digits|mod: a, b|power: a, b|sqrt: x|exp: x|ln: x|sign: x|now: |extract: part FROM time|row_number: |rank: |dense_rank: |lag: x, back|lead: x, ahead|first_value: x|last_value: x|ntile: n";
const own: Record<SqlEngine, string> = {
  postgres: "md5: text|string_agg: text, between|array_agg: x|json_agg: x|jsonb_agg: x|jsonb_build_object: key, value, \u2026|json_build_object: key, value, \u2026|to_jsonb: x|row_to_json: row|jsonb_array_elements: json|jsonb_each: json|jsonb_object_keys: json|jsonb_set: json, path, value|jsonb_typeof: json|" +
    "date_trunc: unit, time|date_part: unit, time|age: a, b|to_char: x, format|to_date: text, format|to_timestamp: seconds|to_number: text, format|make_date: year, month, day|make_interval: |clock_timestamp: |generate_series: from, to, step|" +
    "unnest: array|array_length: array, 1|cardinality: array|array_position: array, x|array_to_string: array, between|string_to_array: text, between|split_part: text, between, n|regexp_replace: text, pattern, to|regexp_match: text, pattern|regexp_matches: text, pattern|" +
    "position: part IN text|strpos: text, part|initcap: text|starts_with: text, start|encode: bytes, format|decode: text, format|format: format, \u2026|trunc: x, digits|random: |gen_random_uuid: |bool_and: x|bool_or: x|every: x|stddev: x|variance: x|" +
    "nextval: sequence|currval: sequence|setval: sequence, n|pg_size_pretty: bytes|pg_total_relation_size: table|pg_typeof: x|current_setting: name|version: ",
  mariadb: "group_concat: x|ifnull: a, b|if: test, then, else|cast: x AS type|convert: x, type|instr: text, part|locate: part, text|substring_index: text, between, n|format: x, digits|field: x, a, b, \u2026|find_in_set: x, list|elt: n, a, b, \u2026|" +
    "date: time|time: time|year: time|month: time|day: time|hour: time|minute: time|second: time|week: time|weekday: time|dayofweek: time|dayname: time|monthname: time|quarter: time|last_day: time|curdate: |curtime: |date_format: time, format|str_to_date: text, format|" +
    "date_add: time, INTERVAL n unit|date_sub: time, INTERVAL n unit|datediff: a, b|timediff: a, b|timestampdiff: unit, a, b|unix_timestamp: |from_unixtime: seconds|truncate: x, digits|rand: |uuid: |hex: x|unhex: text|sha2: text, bits|" +
    "json_extract: json, path|json_unquote: json|json_object: key, value, \u2026|json_array: a, b, \u2026|json_arrayagg: x|json_objectagg: key, value|json_contains: json, value|json_length: json|json_set: json, path, value|json_keys: json|json_valid: text|" +
    "regexp_replace: text, pattern, to|regexp_substr: text, pattern|stddev: x|variance: x|bit_or: x|last_insert_id: |found_rows: |row_count: |database: |version: ",
};
export const functions = (e: SqlEngine): { name: string; takes: string }[] => `${shared}|${own[e]}`.split("|").map(x => { const at = x.indexOf(":"); return { name: x.slice(0, at), takes: x.slice(at + 1).trim() }; });
