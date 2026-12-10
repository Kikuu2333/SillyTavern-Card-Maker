export type OutputFormat = "tags" | "labels";
export type OutputFieldType = "string" | "number" | "boolean";
export type OutputValue = string | number | boolean;

export interface OutputConstraints {
  allowEmpty?: boolean;
  min?: number;
  max?: number;
  choices?: string[];
}

export interface OutputField {
  id: string;
  key: string;
  outputName: string;
  displayName: string;
  aliases: string[];
  type: OutputFieldType;
  required: boolean;
  constraints: OutputConstraints;
  description: string;
  example: string;
  /** 声明供变量模块消费。编辑器不求值或存储运行时状态。 */
  valueSource?: "output" | "manual";
  updateRule?: "replace" | "keep-on-empty";
  initialValue?: OutputValue;
}

export interface OutputProtocol {
  id: string;
  schemaVersion: 1;
  revision: number;
  name: string;
  description: string;
  format: OutputFormat;
  blockTag: string;
  /** 数组顺序即输出顺序。 */
  fields: OutputField[];
  createdAt: number;
  updatedAt: number;
}

export interface ProtocolCapture {
  fieldId: string;
  group: number | string;
}

export interface RegexProtocolBinding {
  protocolId: string;
  captures: ProtocolCapture[];
  /** 编译识别式时启用的兼容选项。手写脚本可交由工作台验证。 */
  acceptAliases?: boolean;
}
