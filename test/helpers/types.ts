// What the servers of images.ts say of their types, as it was looked at. One that
// is not here is new: see sql/dbcopy.live.test.ts.
import type { SqlProduct } from "../../app/types/ipc.ts";

export const SEEN: Record<SqlProduct, string[]> = {
  // Only those that carry.ts does not know: the server uses them for itself.
  PostgreSQL: ["aclitem", "cid", "gtsvector", "pg_brin_bloom_summary", "pg_brin_minmax_multi_summary", "pg_dependencies", "pg_mcv_list", "pg_ndistinct", "pg_node_tree", "pg_snapshot", "refcursor",
    "regcollation", "regconfig", "regdatabase", "regdictionary", "regnamespace", "regoper", "regoperator", "regproc", "regprocedure", "regrole", "regtype", "tid", "txid_snapshot"],
  // MariaDB and MySQL have no list, so these are the pages of their help.
  MariaDB: [
    "associative_array", "auto_increment", "auto_increment faq", "bigint", "binary", "bit", "blob", "blob and text data types", "bool", "boolean", "char", "char byte",
    "char varying", "character", "character set and collation overview", "character sets and collations", "clob", "coordinated universal time",
    "data type storage requirements", "data types", "date", "date and time data types", "datetime", "dec", "dec, numeric, fixed", "decimal", "double",
    "double precision", "enum", "fixed", "float", "float4", "float8", "floating-point accuracy", "inet4", "inet6", "int", "int1", "int2", "int3", "int4", "int8",
    "integer", "internationalization and localization", "json data type", "locales plugin", "long and long varchar", "long char varying", "long character varying",
    "long varbinary", "long varchar", "long varcharacter", "longblob", "longtext", "mediumblob", "mediumint", "mediumtext", "middleint", "national char",
    "national char varying", "national character", "national character varying", "national varchar", "national varcharacter", "nchar", "nchar varchar",
    "nchar varcharacter", "nchar varying", "null values", "number", "numeric", "numeric data type overview", "numeric data types", "raw", "real", "row", "row type of",
    "serial", "server locale", "set character set", "set data type", "set names", "setting character sets and collations", "setting the language for error messages",
    "smallint", "sql_tsi_year", "string data types", "supported character sets and collations", "sys_refcursor", "text", "time", "time zones", "timestamp", "tinyblob",
    "tinyint", "tinytext", "type of", "unicode", "uuid", "uuid data type", "varbinary", "varchar", "varchar2", "varcharacter", "vector", "xmltype", "year data type",
  ],
  MySQL: [
    "auto_increment", "bigint", "binary", "bit", "blob", "blob data type", "boolean", "char", "char byte", "date", "datetime", "dec", "decimal", "double",
    "double precision", "enum", "float", "int", "integer", "longblob", "longtext",
    "mediumblob", "mediumint", "mediumtext", "set data type", "smallint",
    "text", "time", "timestamp", "tinyblob", "tinyint", "tinytext", "varbinary", "varchar", "vector data type",
    "year data type",
  ],
};
