export type GroupType = 'flat' | 'trip' | 'circle' | 'dinner';
export type ExpenseMode = 'quick' | 'itemized';
export type SplitMethod = 'equal' | 'exact' | 'shares';
export type FeeSplitMode = 'proportional' | 'equal';
export type SettlementMethod = 'upi' | 'cash';
export type SettlementStatus = 'pending' | 'confirmed' | 'rejected';

export type AuditAction =
  | 'expense_added'
  | 'expense_edited'
  | 'expense_deleted'
  | 'settlement_initiated'
  | 'settlement_confirmed'
  | 'settlement_rejected'
  | 'settlement_nudged'
  | 'settlement_recorded'
  | 'room_updated';

export interface Member {
  id: string;
  name: string;
  upiId?: string;
  avatarUrl?: string;
  hasPin?: boolean;
}

export interface LineItem {
  id: string;
  name: string;
  amountPaise: number;
  sharedBy: string[];
}

export interface Expense {
  id: string;
  roomId: string;
  title: string;
  mode: ExpenseMode;
  splitMethod?: SplitMethod;
  totalPaise: number;
  paidBy: string;
  sharedBy: string[];
  customSplitsPaise?: Record<string, number>;
  splitWeights?: Record<string, number>;
  lineItems?: LineItem[];
  feePaise?: number;
  feeSplitMode?: FeeSplitMode;
  createdAt: string;
  updatedAt?: string;
  createdBy: string;
}

export interface Settlement {
  id: string;
  roomId: string;
  fromMemberId: string;
  toMemberId: string;
  amountPaise: number;
  method: SettlementMethod;
  status: SettlementStatus;
  referenceNote?: string;
  rejectionReason?: string;
  createdAt: string;
  recordedBy: string;
  confirmedAt?: string;
  confirmedBy?: string;
}

export interface AuditLog {
  id: string;
  roomId: string;
  actorId: string;
  actorName: string;
  action: AuditAction;
  message: string;
  createdAt: string;
}

export interface Transfer {
  fromMemberId: string;
  toMemberId: string;
  amountPaise: number;
}

export interface MemberBalance {
  memberId: string;
  totalPaidPaise: number;
  totalConsumedPaise: number;
  settlementsPaidPaise: number;
  settlementsReceivedPaise: number;
  netPaise: number;
}

export interface Room {
  id: string;
  name: string;
  groupType: GroupType;
  /** Member id of the group owner. Missing on legacy rooms. */
  ownerId?: string;
  members: Member[];
  expenses: Expense[];
  settlements: Settlement[];
  auditLogs: AuditLog[];
  createdAt: string;
  updatedAt: string;
}

export interface LedgerState {
  rooms: Room[];
  activeRoomId: string;
  viewerByRoom: Record<string, string>;
}

export type RoomActionPayload =
  | {
      type: 'expense:upsert';
      actorId: string;
      pin?: string;
      seatToken?: string;
      expense: {
        id?: string;
        title: string;
        mode: ExpenseMode;
        splitMethod?: SplitMethod;
        totalPaise: number;
        paidBy: string;
        sharedBy: string[];
        customSplitsPaise?: Record<string, number>;
        splitWeights?: Record<string, number>;
        lineItems?: LineItem[];
        feePaise?: number;
        feeSplitMode?: FeeSplitMode;
      };
    }
  | {
      type: 'expense:delete';
      actorId: string;
      pin?: string;
      seatToken?: string;
      expenseId: string;
    }
  | {
      type: 'settlement:initiate';
      actorId: string;
      pin?: string;
      seatToken?: string;
      fromMemberId: string;
      toMemberId: string;
      amountPaise: number;
      method: SettlementMethod;
      referenceNote?: string;
    }
  | {
      type: 'settlement:direct_receive';
      actorId: string;
      pin?: string;
      seatToken?: string;
      fromMemberId: string;
      toMemberId: string;
      amountPaise: number;
      method: SettlementMethod;
      referenceNote?: string;
    }
  | {
      type: 'settlement:confirm';
      actorId: string;
      pin?: string;
      seatToken?: string;
      settlementId: string;
    }
  | {
      type: 'settlement:reject';
      actorId: string;
      pin?: string;
      seatToken?: string;
      settlementId: string;
      reason?: string;
    }
  | {
      type: 'settlement:nudge';
      actorId: string;
      pin?: string;
      seatToken?: string;
      fromMemberId: string;
      toMemberId: string;
      amountPaise: number;
    }
  | {
      type: 'member:update_upi';
      actorId: string;
      pin?: string;
      seatToken?: string;
      memberId: string;
      upiId: string;
    }
  | {
      type: 'member:update_avatar';
      actorId: string;
      pin?: string;
      seatToken?: string;
      memberId: string;
      avatarUrl?: string;
    }
  | {
      type: 'member:set_pin';
      actorId: string;
      currentPin?: string;
      seatToken?: string;
      memberId: string;
      newPin: string;
    }
  | {
      type: 'room:update';
      actorId: string;
      pin?: string;
      seatToken?: string;
      name: string;
      groupType: GroupType;
      members: Member[];
      newMemberPins?: Record<string, string>;
    };

export interface LedgerSyncAdapter {
  loadState(): LedgerState;
  saveState(state: LedgerState): void;
  subscribe(onChange: (nextState: LedgerState) => void): () => void;
}
