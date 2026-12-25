export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      account_deactivations: {
        Row: {
          action: string
          created_at: string
          id: string
          performed_by: string | null
          reason: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          id?: string
          performed_by?: string | null
          reason?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          action?: string
          created_at?: string
          id?: string
          performed_by?: string | null
          reason?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      affiliate_attributions: {
        Row: {
          affiliate_id: string
          created_at: string
          first_seen_at: string | null
          landing_path: string | null
          referrer: string | null
          signup_at: string
          updated_at: string
          user_id: string
          utm_campaign: string | null
          utm_medium: string | null
          utm_source: string | null
        }
        ComputedFields: never
        Insert: {
          affiliate_id: string
          created_at?: string
          first_seen_at?: string | null
          landing_path?: string | null
          referrer?: string | null
          signup_at?: string
          updated_at?: string
          user_id: string
          utm_campaign?: string | null
          utm_medium?: string | null
          utm_source?: string | null
        }
        Update: {
          affiliate_id?: string
          created_at?: string
          first_seen_at?: string | null
          landing_path?: string | null
          referrer?: string | null
          signup_at?: string
          updated_at?: string
          user_id?: string
          utm_campaign?: string | null
          utm_medium?: string | null
          utm_source?: string | null
        }
        Relationships: []
      }
      affiliate_clickouts: {
        Row: {
          affiliate_id: string
          created_at: string
          id: string
          referrer: string | null
          target: string
          target_url: string
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          affiliate_id: string
          created_at?: string
          id?: string
          referrer?: string | null
          target: string
          target_url: string
          user_agent?: string | null
        }
        Update: {
          affiliate_id?: string
          created_at?: string
          id?: string
          referrer?: string | null
          target?: string
          target_url?: string
          user_agent?: string | null
        }
        Relationships: []
      }
      affiliate_codes: {
        Row: {
          clicks: number
          code: string
          created_at: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          clicks?: number
          code: string
          created_at?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          clicks?: number
          code?: string
          created_at?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      affiliate_external_sales: {
        Row: {
          affiliate_code: string
          affiliate_user_id: string | null
          created_at: string
          currency: string
          customer_email_hash: string | null
          external_order_id: string
          id: string
          order_number: string | null
          paid_at: string
          raw_payload: Json | null
          source: string
          total_usd: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          affiliate_code: string
          affiliate_user_id?: string | null
          created_at?: string
          currency?: string
          customer_email_hash?: string | null
          external_order_id: string
          id?: string
          order_number?: string | null
          paid_at?: string
          raw_payload?: Json | null
          source: string
          total_usd?: number
          updated_at?: string
        }
        Update: {
          affiliate_code?: string
          affiliate_user_id?: string | null
          created_at?: string
          currency?: string
          customer_email_hash?: string | null
          external_order_id?: string
          id?: string
          order_number?: string | null
          paid_at?: string
          raw_payload?: Json | null
          source?: string
          total_usd?: number
          updated_at?: string
        }
        Relationships: []
      }
      affiliate_rewards: {
        Row: {
          affiliate_user_id: string
          choice: string | null
          chosen_at: string | null
          created_at: string
          granted_at: string | null
          id: string
          kit_order_id: string | null
          referred_user_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          affiliate_user_id: string
          choice?: string | null
          chosen_at?: string | null
          created_at?: string
          granted_at?: string | null
          id?: string
          kit_order_id?: string | null
          referred_user_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          affiliate_user_id?: string
          choice?: string | null
          chosen_at?: string | null
          created_at?: string
          granted_at?: string | null
          id?: string
          kit_order_id?: string | null
          referred_user_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "affiliate_rewards_kit_order_id_fkey"
            columns: ["kit_order_id"]
            isOneToOne: false
            referencedRelation: "kit_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      alchemy_webhooks: {
        Row: {
          callback_url: string
          chain: string
          created_at: string
          signing_key: string
          updated_at: string
          webhook_id: string
        }
        ComputedFields: never
        Insert: {
          callback_url: string
          chain: string
          created_at?: string
          signing_key: string
          updated_at?: string
          webhook_id: string
        }
        Update: {
          callback_url?: string
          chain?: string
          created_at?: string
          signing_key?: string
          updated_at?: string
          webhook_id?: string
        }
        Relationships: []
      }
      api_keys: {
        Row: {
          created_at: string
          id: string
          label: string
          last_used_at: string | null
          prefix: string
          revoked_at: string | null
          secret_hash: string
          store_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          label?: string
          last_used_at?: string | null
          prefix: string
          revoked_at?: string | null
          secret_hash: string
          store_id: string
        }
        Update: {
          created_at?: string
          id?: string
          label?: string
          last_used_at?: string | null
          prefix?: string
          revoked_at?: string | null
          secret_hash?: string
          store_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "api_keys_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      api_rate_counters: {
        Row: {
          hits: number
          key_id: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          hits?: number
          key_id: string
          window_start: string
        }
        Update: {
          hits?: number
          key_id?: string
          window_start?: string
        }
        Relationships: []
      }
      api_store_rate_counters: {
        Row: {
          hits: number
          store_id: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          hits?: number
          store_id: string
          window_start: string
        }
        Update: {
          hits?: number
          store_id?: string
          window_start?: string
        }
        Relationships: []
      }
      blocked_email_domains: {
        Row: {
          created_at: string
          domain: string
          reason: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          domain: string
          reason?: string | null
        }
        Update: {
          created_at?: string
          domain?: string
          reason?: string | null
        }
        Relationships: []
      }
      card_partners: {
        Row: {
          active: boolean
          card_domains: string[]
          created_at: string
          donation_address: string | null
          id: string
          is_default: boolean
          name: string
          pay_url: string
          report_url: string | null
          secret: string | null
          secret_fingerprint: string | null
          updated_at: string
          uses_legacy_secret: boolean
          wallet_address: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          card_domains?: string[]
          created_at?: string
          donation_address?: string | null
          id?: string
          is_default?: boolean
          name: string
          pay_url: string
          report_url?: string | null
          secret?: string | null
          secret_fingerprint?: string | null
          updated_at?: string
          uses_legacy_secret?: boolean
          wallet_address?: string | null
        }
        Update: {
          active?: boolean
          card_domains?: string[]
          created_at?: string
          donation_address?: string | null
          id?: string
          is_default?: boolean
          name?: string
          pay_url?: string
          report_url?: string | null
          secret?: string | null
          secret_fingerprint?: string | null
          updated_at?: string
          uses_legacy_secret?: boolean
          wallet_address?: string | null
        }
        Relationships: []
      }
      card_payment_events: {
        Row: {
          created_at: string
          duration_ms: number | null
          http_status: number | null
          id: string
          invoice_id: string
          partner_id: string | null
          payment_id: string | null
          reason: string | null
          status: string | null
          step: string
          store_id: string | null
          terminal_id: string | null
          txid: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          duration_ms?: number | null
          http_status?: number | null
          id?: string
          invoice_id: string
          partner_id?: string | null
          payment_id?: string | null
          reason?: string | null
          status?: string | null
          step: string
          store_id?: string | null
          terminal_id?: string | null
          txid?: string | null
        }
        Update: {
          created_at?: string
          duration_ms?: number | null
          http_status?: number | null
          id?: string
          invoice_id?: string
          partner_id?: string | null
          payment_id?: string | null
          reason?: string | null
          status?: string | null
          step?: string
          store_id?: string | null
          terminal_id?: string | null
          txid?: string | null
        }
        Relationships: []
      }
      chain_config_audit: {
        Row: {
          action: string
          chain: Database["public"]["Enums"]["chain_kind"]
          created_at: string
          id: string
          new_xpub: string | null
          new_xpub_or_address: string | null
          notified_at: string | null
          old_xpub: string | null
          old_xpub_or_address: string | null
          source: string | null
          store_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          chain: Database["public"]["Enums"]["chain_kind"]
          created_at?: string
          id?: string
          new_xpub?: string | null
          new_xpub_or_address?: string | null
          notified_at?: string | null
          old_xpub?: string | null
          old_xpub_or_address?: string | null
          source?: string | null
          store_id: string
        }
        Update: {
          action?: string
          chain?: Database["public"]["Enums"]["chain_kind"]
          created_at?: string
          id?: string
          new_xpub?: string | null
          new_xpub_or_address?: string | null
          notified_at?: string | null
          old_xpub?: string | null
          old_xpub_or_address?: string | null
          source?: string | null
          store_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chain_config_audit_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      chain_configs: {
        Row: {
          chain: Database["public"]["Enums"]["chain_kind"]
          created_at: string
          derivation_path: string | null
          display_order: number
          enabled: boolean
          id: string
          network: string
          next_address_index: number
          next_derivation_index: number
          pending_activates_at: string | null
          pending_requested_at: string | null
          pending_xpub: string | null
          pending_xpub_or_address: string | null
          qr_address_only: boolean
          stables: string[]
          store_id: string
          updated_at: string
          xpub: string | null
          xpub_or_address: string
        }
        ComputedFields: never
        Insert: {
          chain: Database["public"]["Enums"]["chain_kind"]
          created_at?: string
          derivation_path?: string | null
          display_order?: number
          enabled?: boolean
          id?: string
          network?: string
          next_address_index?: number
          next_derivation_index?: number
          pending_activates_at?: string | null
          pending_requested_at?: string | null
          pending_xpub?: string | null
          pending_xpub_or_address?: string | null
          qr_address_only?: boolean
          stables?: string[]
          store_id: string
          updated_at?: string
          xpub?: string | null
          xpub_or_address: string
        }
        Update: {
          chain?: Database["public"]["Enums"]["chain_kind"]
          created_at?: string
          derivation_path?: string | null
          display_order?: number
          enabled?: boolean
          id?: string
          network?: string
          next_address_index?: number
          next_derivation_index?: number
          pending_activates_at?: string | null
          pending_requested_at?: string | null
          pending_xpub?: string | null
          pending_xpub_or_address?: string | null
          qr_address_only?: boolean
          stables?: string[]
          store_id?: string
          updated_at?: string
          xpub?: string | null
          xpub_or_address?: string
        }
        Relationships: [
          {
            foreignKeyName: "chain_configs_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      cron_secret: {
        Row: {
          created_at: string
          id: number
          secret: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: number
          secret?: string
        }
        Update: {
          created_at?: string
          id?: number
          secret?: string
        }
        Relationships: []
      }
      customer_marketing_consents: {
        Row: {
          consent_text: string
          consented_at: string
          email: string
          id: string
          invoice_id: string
          revoked_at: string | null
          source: string
          store_id: string
        }
        ComputedFields: never
        Insert: {
          consent_text: string
          consented_at?: string
          email: string
          id?: string
          invoice_id: string
          revoked_at?: string | null
          source: string
          store_id: string
        }
        Update: {
          consent_text?: string
          consented_at?: string
          email?: string
          id?: string
          invoice_id?: string
          revoked_at?: string | null
          source?: string
          store_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_marketing_consents_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_marketing_consents_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      demo_account_resets: {
        Row: {
          created_at: string
          deleted_summary: Json | null
          email: string
          id: string
          token_hash: string
          used_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_summary?: Json | null
          email: string
          id?: string
          token_hash: string
          used_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          deleted_summary?: Json | null
          email?: string
          id?: string
          token_hash?: string
          used_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      derived_addresses: {
        Row: {
          address: string
          address_index: number
          chain_config_id: string
          created_at: string
          id: string
          store_id: string
        }
        ComputedFields: never
        Insert: {
          address: string
          address_index: number
          chain_config_id: string
          created_at?: string
          id?: string
          store_id: string
        }
        Update: {
          address?: string
          address_index?: number
          chain_config_id?: string
          created_at?: string
          id?: string
          store_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "derived_addresses_chain_config_id_fkey"
            columns: ["chain_config_id"]
            isOneToOne: false
            referencedRelation: "chain_configs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "derived_addresses_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      egiving_recipients: {
        Row: {
          active: boolean
          address: string
          blocked: boolean
          blurb: string | null
          category: string | null
          city: string | null
          code: string | null
          coin_id: string | null
          created_at: string
          featured: boolean
          give_url: string | null
          kind: string
          logo_url: string | null
          name: string
          page_url: string | null
          pending_activates_at: string | null
          pending_address: string | null
          pending_payload: Json | null
          retired_at: string | null
          slug: string | null
          source: string
          synced_at: string | null
          website: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          address: string
          blocked?: boolean
          blurb?: string | null
          category?: string | null
          city?: string | null
          code?: string | null
          coin_id?: string | null
          created_at?: string
          featured?: boolean
          give_url?: string | null
          kind: string
          logo_url?: string | null
          name: string
          page_url?: string | null
          pending_activates_at?: string | null
          pending_address?: string | null
          pending_payload?: Json | null
          retired_at?: string | null
          slug?: string | null
          source?: string
          synced_at?: string | null
          website?: string | null
        }
        Update: {
          active?: boolean
          address?: string
          blocked?: boolean
          blurb?: string | null
          category?: string | null
          city?: string | null
          code?: string | null
          coin_id?: string | null
          created_at?: string
          featured?: boolean
          give_url?: string | null
          kind?: string
          logo_url?: string | null
          name?: string
          page_url?: string | null
          pending_activates_at?: string | null
          pending_address?: string | null
          pending_payload?: Json | null
          retired_at?: string | null
          slug?: string | null
          source?: string
          synced_at?: string | null
          website?: string | null
        }
        Relationships: []
      }
      egiving_sync_reviews: {
        Row: {
          actor_id: string | null
          created_at: string
          id: string
          reviewed_at: string | null
          sent_at: string
          snapshot: NonNullable<Json>
          status: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          created_at?: string
          id?: string
          reviewed_at?: string | null
          sent_at: string
          snapshot: NonNullable<Json>
          status?: string
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          id?: string
          reviewed_at?: string | null
          sent_at?: string
          snapshot?: NonNullable<Json>
          status?: string
        }
        Relationships: []
      }
      email_send_log: {
        Row: {
          created_at: string
          error_message: string | null
          id: string
          message_id: string | null
          metadata: Json | null
          recipient_email: string
          status: string
          template_name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error_message?: string | null
          id?: string
          message_id?: string | null
          metadata?: Json | null
          recipient_email: string
          status: string
          template_name: string
        }
        Update: {
          created_at?: string
          error_message?: string | null
          id?: string
          message_id?: string | null
          metadata?: Json | null
          recipient_email?: string
          status?: string
          template_name?: string
        }
        Relationships: []
      }
      email_send_state: {
        Row: {
          auth_email_ttl_minutes: number
          batch_size: number
          id: number
          retry_after_until: string | null
          send_delay_ms: number
          transactional_email_ttl_minutes: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auth_email_ttl_minutes?: number
          batch_size?: number
          id?: number
          retry_after_until?: string | null
          send_delay_ms?: number
          transactional_email_ttl_minutes?: number
          updated_at?: string
        }
        Update: {
          auth_email_ttl_minutes?: number
          batch_size?: number
          id?: number
          retry_after_until?: string | null
          send_delay_ms?: number
          transactional_email_ttl_minutes?: number
          updated_at?: string
        }
        Relationships: []
      }
      email_unsubscribe_tokens: {
        Row: {
          created_at: string
          email: string
          id: string
          token: string
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          id?: string
          token: string
          used_at?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          token?: string
          used_at?: string | null
        }
        Relationships: []
      }
      fast_enrollments: {
        Row: {
          activated_at: string | null
          business_description: string | null
          business_name: string
          category: string | null
          city: string | null
          coin_id: string
          consent_record: Json | null
          contact_name: string
          country: string | null
          created_at: string
          directory_approved_at: string | null
          directory_approved_by: string | null
          directory_opt_in: boolean
          egiving_opt_in: boolean
          email: string
          enrolled_by: string | null
          id: string
          ip: string | null
          phone: string | null
          postal_code: string | null
          region: string | null
          released_at: string | null
          released_by: string | null
          signature_path: string | null
          signed_at: string | null
          status: string
          store_id: string | null
          street: string | null
          tsd_address: string
          website: string | null
          welcome_error: string | null
          welcome_sent_at: string | null
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          business_description?: string | null
          business_name: string
          category?: string | null
          city?: string | null
          coin_id: string
          consent_record?: Json | null
          contact_name: string
          country?: string | null
          created_at?: string
          directory_approved_at?: string | null
          directory_approved_by?: string | null
          directory_opt_in?: boolean
          egiving_opt_in?: boolean
          email: string
          enrolled_by?: string | null
          id?: string
          ip?: string | null
          phone?: string | null
          postal_code?: string | null
          region?: string | null
          released_at?: string | null
          released_by?: string | null
          signature_path?: string | null
          signed_at?: string | null
          status?: string
          store_id?: string | null
          street?: string | null
          tsd_address: string
          website?: string | null
          welcome_error?: string | null
          welcome_sent_at?: string | null
        }
        Update: {
          activated_at?: string | null
          business_description?: string | null
          business_name?: string
          category?: string | null
          city?: string | null
          coin_id?: string
          consent_record?: Json | null
          contact_name?: string
          country?: string | null
          created_at?: string
          directory_approved_at?: string | null
          directory_approved_by?: string | null
          directory_opt_in?: boolean
          egiving_opt_in?: boolean
          email?: string
          enrolled_by?: string | null
          id?: string
          ip?: string | null
          phone?: string | null
          postal_code?: string | null
          region?: string | null
          released_at?: string | null
          released_by?: string | null
          signature_path?: string | null
          signed_at?: string | null
          status?: string
          store_id?: string | null
          street?: string | null
          tsd_address?: string
          website?: string | null
          welcome_error?: string | null
          welcome_sent_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "fast_enrollments_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      give_sale_reports: {
        Row: {
          attempt: number
          created_at: string
          delivered_at: string | null
          id: string
          invoice_id: string
          last_error: string | null
          last_payload: Json | null
          last_status: number | null
          next_retry_at: string
        }
        ComputedFields: never
        Insert: {
          attempt?: number
          created_at?: string
          delivered_at?: string | null
          id?: string
          invoice_id: string
          last_error?: string | null
          last_payload?: Json | null
          last_status?: number | null
          next_retry_at?: string
        }
        Update: {
          attempt?: number
          created_at?: string
          delivered_at?: string | null
          id?: string
          invoice_id?: string
          last_error?: string | null
          last_payload?: Json | null
          last_status?: number | null
          next_retry_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "give_sale_reports_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: true
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      give_sale_shares: {
        Row: {
          attempts: number
          claimed_at: string | null
          created_at: string
          given_amount: number
          invoice_id: string
          last_error: string | null
          last_tried_at: string | null
          merchant_amount: number
          next_try_at: string
          paid_at: string
          program_amount: number
          recipients: Json
          resolved_at: string | null
          status: string
          store_id: string
          txid: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          claimed_at?: string | null
          created_at?: string
          given_amount?: number
          invoice_id: string
          last_error?: string | null
          last_tried_at?: string | null
          merchant_amount?: number
          next_try_at?: string
          paid_at?: string
          program_amount?: number
          recipients?: Json
          resolved_at?: string | null
          status?: string
          store_id: string
          txid?: string | null
        }
        Update: {
          attempts?: number
          claimed_at?: string | null
          created_at?: string
          given_amount?: number
          invoice_id?: string
          last_error?: string | null
          last_tried_at?: string | null
          merchant_amount?: number
          next_try_at?: string
          paid_at?: string
          program_amount?: number
          recipients?: Json
          resolved_at?: string | null
          status?: string
          store_id?: string
          txid?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "give_sale_shares_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: true
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "give_sale_shares_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      hme_give_sync: {
        Row: {
          backup: Json | null
          id: number
          last_attempt_at: string | null
          last_error: string | null
          last_issued_at: string | null
          last_rejected_at: string | null
          last_rejected_partner: string | null
          last_rejected_status: number | null
          last_synced_at: string | null
          recipient_count: number
          rejected_count: number
          stale_alerted_at: string | null
          unknown_rejected_count: number
        }
        ComputedFields: never
        Insert: {
          backup?: Json | null
          id?: number
          last_attempt_at?: string | null
          last_error?: string | null
          last_issued_at?: string | null
          last_rejected_at?: string | null
          last_rejected_partner?: string | null
          last_rejected_status?: number | null
          last_synced_at?: string | null
          recipient_count?: number
          rejected_count?: number
          stale_alerted_at?: string | null
          unknown_rejected_count?: number
        }
        Update: {
          backup?: Json | null
          id?: number
          last_attempt_at?: string | null
          last_error?: string | null
          last_issued_at?: string | null
          last_rejected_at?: string | null
          last_rejected_partner?: string | null
          last_rejected_status?: number | null
          last_synced_at?: string | null
          recipient_count?: number
          rejected_count?: number
          stale_alerted_at?: string | null
          unknown_rejected_count?: number
        }
        Relationships: []
      }
      hme_member_links: {
        Row: {
          created_at: string
          member_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          member_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          member_id?: string
          user_id?: string
        }
        Relationships: []
      }
      hme_signup_events: {
        Row: {
          created_at: string
          ref: string | null
          sent_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          ref?: string | null
          sent_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          ref?: string | null
          sent_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      hme_sso_nonces: {
        Row: {
          nonce: string
          used_at: string
        }
        ComputedFields: never
        Insert: {
          nonce: string
          used_at?: string
        }
        Update: {
          nonce?: string
          used_at?: string
        }
        Relationships: []
      }
      invoice_email_daily: {
        Row: {
          alerted: boolean
          day: string
          sent: number
          store_id: string
          warning_alerted: boolean
        }
        ComputedFields: never
        Insert: {
          alerted?: boolean
          day: string
          sent?: number
          store_id: string
          warning_alerted?: boolean
        }
        Update: {
          alerted?: boolean
          day?: string
          sent?: number
          store_id?: string
          warning_alerted?: boolean
        }
        Relationships: []
      }
      invoice_email_recipient_daily: {
        Row: {
          day: string
          recipient_hash: string
          sent: number
          store_id: string
        }
        ComputedFields: never
        Insert: {
          day: string
          recipient_hash: string
          sent?: number
          store_id: string
        }
        Update: {
          day?: string
          recipient_hash?: string
          sent?: number
          store_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_email_recipient_daily_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_tap_nonces: {
        Row: {
          consumed_at: string | null
          created_at: string
          expires_at: string
          id: string
          invoice_id: string
          nonce: string
        }
        ComputedFields: never
        Insert: {
          consumed_at?: string | null
          created_at?: string
          expires_at: string
          id?: string
          invoice_id: string
          nonce: string
        }
        Update: {
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          invoice_id?: string
          nonce?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_tap_nonces_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          address: string | null
          address_index: number | null
          buyer_email: string | null
          chain: Database["public"]["Enums"]["chain_kind"] | null
          created_at: string
          crypto_amount: number | null
          customer_email: string | null
          derivation_index: number | null
          description: string | null
          discount_pct: number | null
          discount_usd: number | null
          email_send_count: number
          email_sent_at: string | null
          expires_at: string
          external_order_id: string | null
          fiat_amount: number
          fiat_currency: string
          first_viewed_at: string | null
          id: string
          kyc_level_override: Database["public"]["Enums"]["kyc_level"] | null
          kyc_reference: string | null
          kyc_status: Database["public"]["Enums"]["kyc_status"]
          last_viewed_at: string | null
          late_checked_at: string | null
          payment_program: string | null
          rate: number | null
          redirect_url: string | null
          signature_data_url: string | null
          signature_path: string | null
          status: Database["public"]["Enums"]["invoice_status"]
          store_id: string
          token_symbol: string | null
          updated_at: string
          view_count: number
          wallet_event: string | null
          wallet_event_at: string | null
          wallet_partner_name: string | null
          wallet_submitted_at: string | null
          wallet_txid: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          address_index?: number | null
          buyer_email?: string | null
          chain?: Database["public"]["Enums"]["chain_kind"] | null
          created_at?: string
          crypto_amount?: number | null
          customer_email?: string | null
          derivation_index?: number | null
          description?: string | null
          discount_pct?: number | null
          discount_usd?: number | null
          email_send_count?: number
          email_sent_at?: string | null
          expires_at: string
          external_order_id?: string | null
          fiat_amount: number
          fiat_currency: string
          first_viewed_at?: string | null
          id?: string
          kyc_level_override?: Database["public"]["Enums"]["kyc_level"] | null
          kyc_reference?: string | null
          kyc_status?: Database["public"]["Enums"]["kyc_status"]
          last_viewed_at?: string | null
          late_checked_at?: string | null
          payment_program?: string | null
          rate?: number | null
          redirect_url?: string | null
          signature_data_url?: string | null
          signature_path?: string | null
          status?: Database["public"]["Enums"]["invoice_status"]
          store_id: string
          token_symbol?: string | null
          updated_at?: string
          view_count?: number
          wallet_event?: string | null
          wallet_event_at?: string | null
          wallet_partner_name?: string | null
          wallet_submitted_at?: string | null
          wallet_txid?: string | null
        }
        Update: {
          address?: string | null
          address_index?: number | null
          buyer_email?: string | null
          chain?: Database["public"]["Enums"]["chain_kind"] | null
          created_at?: string
          crypto_amount?: number | null
          customer_email?: string | null
          derivation_index?: number | null
          description?: string | null
          discount_pct?: number | null
          discount_usd?: number | null
          email_send_count?: number
          email_sent_at?: string | null
          expires_at?: string
          external_order_id?: string | null
          fiat_amount?: number
          fiat_currency?: string
          first_viewed_at?: string | null
          id?: string
          kyc_level_override?: Database["public"]["Enums"]["kyc_level"] | null
          kyc_reference?: string | null
          kyc_status?: Database["public"]["Enums"]["kyc_status"]
          last_viewed_at?: string | null
          late_checked_at?: string | null
          payment_program?: string | null
          rate?: number | null
          redirect_url?: string | null
          signature_data_url?: string | null
          signature_path?: string | null
          status?: Database["public"]["Enums"]["invoice_status"]
          store_id?: string
          token_symbol?: string | null
          updated_at?: string
          view_count?: number
          wallet_event?: string | null
          wallet_event_at?: string | null
          wallet_partner_name?: string | null
          wallet_submitted_at?: string | null
          wallet_txid?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      kit_orders: {
        Row: {
          bm_attempt_count: number
          bm_last_error: string | null
          bm_order_id: string | null
          bm_order_number: string | null
          bm_synced_at: string | null
          created_at: string
          email: string
          first_year_price_usd: number
          full_name: string
          id: string
          include_first_year: boolean
          invoice_id: string | null
          kit_price_usd: number
          phone: string | null
          ship_city: string
          ship_country: string
          ship_line1: string
          ship_line2: string | null
          ship_postal: string
          ship_region: string | null
          status: string
          subtotal_usd: number
          total_usd: number
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          bm_attempt_count?: number
          bm_last_error?: string | null
          bm_order_id?: string | null
          bm_order_number?: string | null
          bm_synced_at?: string | null
          created_at?: string
          email: string
          first_year_price_usd?: number
          full_name: string
          id?: string
          include_first_year?: boolean
          invoice_id?: string | null
          kit_price_usd?: number
          phone?: string | null
          ship_city: string
          ship_country: string
          ship_line1: string
          ship_line2?: string | null
          ship_postal: string
          ship_region?: string | null
          status?: string
          subtotal_usd: number
          total_usd: number
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          bm_attempt_count?: number
          bm_last_error?: string | null
          bm_order_id?: string | null
          bm_order_number?: string | null
          bm_synced_at?: string | null
          created_at?: string
          email?: string
          first_year_price_usd?: number
          full_name?: string
          id?: string
          include_first_year?: boolean
          invoice_id?: string | null
          kit_price_usd?: number
          phone?: string | null
          ship_city?: string
          ship_country?: string
          ship_line1?: string
          ship_line2?: string | null
          ship_postal?: string
          ship_region?: string | null
          status?: string
          subtotal_usd?: number
          total_usd?: number
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "kit_orders_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      kyc_verifications: {
        Row: {
          country_code: string | null
          created_at: string
          email_verified: boolean | null
          id: string
          invoice_id: string
          ip_blocked: boolean | null
          level: Database["public"]["Enums"]["kyc_level"]
          notes: string | null
          provider: Database["public"]["Enums"]["kyc_provider"]
          reference: string | null
          risk_label: string | null
          risk_score: number | null
          sanctions_flag: boolean | null
          status: Database["public"]["Enums"]["kyc_status"]
          updated_at: string
          wallet_address: string | null
        }
        ComputedFields: never
        Insert: {
          country_code?: string | null
          created_at?: string
          email_verified?: boolean | null
          id?: string
          invoice_id: string
          ip_blocked?: boolean | null
          level: Database["public"]["Enums"]["kyc_level"]
          notes?: string | null
          provider?: Database["public"]["Enums"]["kyc_provider"]
          reference?: string | null
          risk_label?: string | null
          risk_score?: number | null
          sanctions_flag?: boolean | null
          status?: Database["public"]["Enums"]["kyc_status"]
          updated_at?: string
          wallet_address?: string | null
        }
        Update: {
          country_code?: string | null
          created_at?: string
          email_verified?: boolean | null
          id?: string
          invoice_id?: string
          ip_blocked?: boolean | null
          level?: Database["public"]["Enums"]["kyc_level"]
          notes?: string | null
          provider?: Database["public"]["Enums"]["kyc_provider"]
          reference?: string | null
          risk_label?: string | null
          risk_score?: number | null
          sanctions_flag?: boolean | null
          status?: Database["public"]["Enums"]["kyc_status"]
          updated_at?: string
          wallet_address?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "kyc_verifications_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          admin_notes: string | null
          assignee: string | null
          business: string | null
          created_at: string
          email: string
          follow_up_at: string | null
          id: string
          interest: string
          ip_address: string | null
          last_contacted_at: string | null
          market: string
          message: string | null
          name: string
          phone: string | null
          preferred_time: string | null
          source: string | null
          status: string
          telegram: string | null
          updated_at: string
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          admin_notes?: string | null
          assignee?: string | null
          business?: string | null
          created_at?: string
          email: string
          follow_up_at?: string | null
          id?: string
          interest: string
          ip_address?: string | null
          last_contacted_at?: string | null
          market: string
          message?: string | null
          name: string
          phone?: string | null
          preferred_time?: string | null
          source?: string | null
          status?: string
          telegram?: string | null
          updated_at?: string
          user_agent?: string | null
        }
        Update: {
          admin_notes?: string | null
          assignee?: string | null
          business?: string | null
          created_at?: string
          email?: string
          follow_up_at?: string | null
          id?: string
          interest?: string
          ip_address?: string | null
          last_contacted_at?: string | null
          market?: string
          message?: string | null
          name?: string
          phone?: string | null
          preferred_time?: string | null
          source?: string | null
          status?: string
          telegram?: string | null
          updated_at?: string
          user_agent?: string | null
        }
        Relationships: []
      }
      lightning_credits: {
        Row: {
          amount_sats: number
          created_at: string
          id: string
          invoice_id: string | null
          lightning_invoice_id: string | null
          store_id: string
          sweep_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_sats: number
          created_at?: string
          id?: string
          invoice_id?: string | null
          lightning_invoice_id?: string | null
          store_id: string
          sweep_id?: string | null
        }
        Update: {
          amount_sats?: number
          created_at?: string
          id?: string
          invoice_id?: string | null
          lightning_invoice_id?: string | null
          store_id?: string
          sweep_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lightning_credits_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lightning_credits_lightning_invoice_id_fkey"
            columns: ["lightning_invoice_id"]
            isOneToOne: false
            referencedRelation: "lightning_invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lightning_credits_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lightning_credits_sweep_id_fkey"
            columns: ["sweep_id"]
            isOneToOne: false
            referencedRelation: "lightning_sweeps"
            referencedColumns: ["id"]
          },
        ]
      }
      lightning_invoices: {
        Row: {
          amount_paid_sats: number
          amount_sats: number
          created_at: string
          expires_at: string | null
          id: string
          invoice_id: string | null
          payment_hash: string
          payment_request: string
          settled_at: string | null
          state: string
          store_id: string
        }
        ComputedFields: never
        Insert: {
          amount_paid_sats?: number
          amount_sats: number
          created_at?: string
          expires_at?: string | null
          id?: string
          invoice_id?: string | null
          payment_hash: string
          payment_request: string
          settled_at?: string | null
          state?: string
          store_id: string
        }
        Update: {
          amount_paid_sats?: number
          amount_sats?: number
          created_at?: string
          expires_at?: string | null
          id?: string
          invoice_id?: string | null
          payment_hash?: string
          payment_request?: string
          settled_at?: string | null
          state?: string
          store_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lightning_invoices_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lightning_invoices_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      lightning_sweeps: {
        Row: {
          address: string
          amount_sats: number
          completed_at: string | null
          created_at: string
          error: string | null
          fee_sats: number | null
          id: string
          status: string
          store_id: string
          txid: string | null
        }
        ComputedFields: never
        Insert: {
          address: string
          amount_sats: number
          completed_at?: string | null
          created_at?: string
          error?: string | null
          fee_sats?: number | null
          id?: string
          status?: string
          store_id: string
          txid?: string | null
        }
        Update: {
          address?: string
          amount_sats?: number
          completed_at?: string | null
          created_at?: string
          error?: string | null
          fee_sats?: number | null
          id?: string
          status?: string
          store_id?: string
          txid?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lightning_sweeps_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      markets: {
        Row: {
          active: boolean
          created_at: string
          id: string
          manager_email: string | null
          manager_name: string | null
          manager_telegram: string | null
          name: string
          notes: string | null
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          manager_email?: string | null
          manager_name?: string | null
          manager_telegram?: string | null
          name: string
          notes?: string | null
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          manager_email?: string | null
          manager_name?: string | null
          manager_telegram?: string | null
          name?: string
          notes?: string | null
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      members_geo: {
        Row: {
          city: string | null
          country: string
          created_at: string
          id: number
          lat: number
          lng: number
          source: string | null
          state: string | null
          zip: string | null
        }
        ComputedFields: never
        Insert: {
          city?: string | null
          country?: string
          created_at?: string
          id?: number
          lat: number
          lng: number
          source?: string | null
          state?: string | null
          zip?: string | null
        }
        Update: {
          city?: string | null
          country?: string
          created_at?: string
          id?: number
          lat?: number
          lng?: number
          source?: string | null
          state?: string | null
          zip?: string | null
        }
        Relationships: []
      }
      merchant_alerts: {
        Row: {
          country: string
          created_at: string
          email: string | null
          id: string
          lat: number | null
          lng: number | null
          postal_code: string
          radius_miles: number
          status: string
          telegram: string | null
        }
        ComputedFields: never
        Insert: {
          country?: string
          created_at?: string
          email?: string | null
          id?: string
          lat?: number | null
          lng?: number | null
          postal_code: string
          radius_miles?: number
          status?: string
          telegram?: string | null
        }
        Update: {
          country?: string
          created_at?: string
          email?: string | null
          id?: string
          lat?: number | null
          lng?: number | null
          postal_code?: string
          radius_miles?: number
          status?: string
          telegram?: string | null
        }
        Relationships: []
      }
      notification_log: {
        Row: {
          body: string | null
          channel: string
          created_at: string
          error: string | null
          event: string
          id: string
          metadata: Json | null
          recipient: string
          status: string
          subject: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          channel: string
          created_at?: string
          error?: string | null
          event: string
          id?: string
          metadata?: Json | null
          recipient: string
          status?: string
          subject?: string | null
          user_id: string
        }
        Update: {
          body?: string | null
          channel?: string
          created_at?: string
          error?: string | null
          event?: string
          id?: string
          metadata?: Json | null
          recipient?: string
          status?: string
          subject?: string | null
          user_id?: string
        }
        Relationships: []
      }
      notification_prefs: {
        Row: {
          created_at: string
          email_address: string | null
          email_enabled: boolean
          events: NonNullable<Json>
          telegram_chat_id: string | null
          telegram_enabled: boolean
          telegram_username: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email_address?: string | null
          email_enabled?: boolean
          events?: NonNullable<Json>
          telegram_chat_id?: string | null
          telegram_enabled?: boolean
          telegram_username?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          email_address?: string | null
          email_enabled?: boolean
          events?: NonNullable<Json>
          telegram_chat_id?: string | null
          telegram_enabled?: boolean
          telegram_username?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      payment_progress_notices: {
        Row: {
          event: string
          id: string
          invoice_id: string
          partner_id: string
          received_at: string
          request_id: string
          txid: string | null
        }
        ComputedFields: never
        Insert: {
          event: string
          id?: string
          invoice_id: string
          partner_id: string
          received_at?: string
          request_id: string
          txid?: string | null
        }
        Update: {
          event?: string
          id?: string
          invoice_id?: string
          partner_id?: string
          received_at?: string
          request_id?: string
          txid?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_progress_notices_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_progress_notices_partner_id_fkey"
            columns: ["partner_id"]
            isOneToOne: false
            referencedRelation: "card_partners"
            referencedColumns: ["id"]
          },
        ]
      }
      plans: {
        Row: {
          active: boolean
          created_at: string
          features: NonNullable<Json>
          id: string
          invoice_limit: number | null
          monthly_price_usd: number
          name: string
          sort_order: number
          volume_limit_usd: number | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          features?: NonNullable<Json>
          id: string
          invoice_limit?: number | null
          monthly_price_usd?: number
          name: string
          sort_order?: number
          volume_limit_usd?: number | null
        }
        Update: {
          active?: boolean
          created_at?: string
          features?: NonNullable<Json>
          id?: string
          invoice_limit?: number | null
          monthly_price_usd?: number
          name?: string
          sort_order?: number
          volume_limit_usd?: number | null
        }
        Relationships: []
      }
      platform_settings: {
        Row: {
          key: string
          updated_at: string
          value: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          key: string
          updated_at?: string
          value: NonNullable<Json>
        }
        Update: {
          key?: string
          updated_at?: string
          value?: NonNullable<Json>
        }
        Relationships: []
      }
      pop_awards: {
        Row: {
          created_at: string
          id: string
          invoice_id: string
          partner_id: string | null
          pop: number
          reason: string | null
          release_at: string | null
          sale_usd: number
          shopper_ref: string
          status: string
          store_id: string
          txid: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          invoice_id: string
          partner_id?: string | null
          pop: number
          reason?: string | null
          release_at?: string | null
          sale_usd: number
          shopper_ref: string
          status: string
          store_id: string
          txid: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          invoice_id?: string
          partner_id?: string | null
          pop?: number
          reason?: string | null
          release_at?: string | null
          sale_usd?: number
          shopper_ref?: string
          status?: string
          store_id?: string
          txid?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pop_awards_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: true
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pop_awards_partner_id_fkey"
            columns: ["partner_id"]
            isOneToOne: false
            referencedRelation: "card_partners"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pop_awards_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_releases: {
        Row: {
          apk_path: string
          created_at: string
          id: string
          notes: string | null
          published_at: string
          sha256: string
          version: string
        }
        ComputedFields: never
        Insert: {
          apk_path: string
          created_at?: string
          id?: string
          notes?: string | null
          published_at?: string
          sha256: string
          version: string
        }
        Update: {
          apk_path?: string
          created_at?: string
          id?: string
          notes?: string | null
          published_at?: string
          sha256?: string
          version?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          affiliate_id: string | null
          avatar_url: string | null
          created_at: string
          deactivated_at: string | null
          deactivated_by: string | null
          deactivated_reason: string | null
          email: string | null
          full_name: string | null
          onboarding_completed_at: string | null
          onboarding_step: string | null
          terminal_order_clicked_at: string | null
          timezone: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          affiliate_id?: string | null
          avatar_url?: string | null
          created_at?: string
          deactivated_at?: string | null
          deactivated_by?: string | null
          deactivated_reason?: string | null
          email?: string | null
          full_name?: string | null
          onboarding_completed_at?: string | null
          onboarding_step?: string | null
          terminal_order_clicked_at?: string | null
          timezone?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          affiliate_id?: string | null
          avatar_url?: string | null
          created_at?: string
          deactivated_at?: string | null
          deactivated_by?: string | null
          deactivated_reason?: string | null
          email?: string | null
          full_name?: string | null
          onboarding_completed_at?: string | null
          onboarding_step?: string | null
          terminal_order_clicked_at?: string | null
          timezone?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      public_rate_counters: {
        Row: {
          bucket: string
          hits: number
          subject_hash: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          bucket: string
          hits?: number
          subject_hash: string
          window_start: string
        }
        Update: {
          bucket?: string
          hits?: number
          subject_hash?: string
          window_start?: string
        }
        Relationships: []
      }
      public_terminals: {
        Row: {
          active: boolean
          allow_custom_amount: boolean
          created_at: string
          created_by: string | null
          cta_label: string | null
          currency: string | null
          id: string
          is_donation: boolean
          max_amount: number
          min_amount: number
          preset_amounts: number[]
          slug: string
          store_id: string
          subtitle: string | null
          title: string | null
          updated_at: string
          view_count: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          allow_custom_amount?: boolean
          created_at?: string
          created_by?: string | null
          cta_label?: string | null
          currency?: string | null
          id?: string
          is_donation?: boolean
          max_amount?: number
          min_amount?: number
          preset_amounts?: number[]
          slug: string
          store_id: string
          subtitle?: string | null
          title?: string | null
          updated_at?: string
          view_count?: number
        }
        Update: {
          active?: boolean
          allow_custom_amount?: boolean
          created_at?: string
          created_by?: string | null
          cta_label?: string | null
          currency?: string | null
          id?: string
          is_donation?: boolean
          max_amount?: number
          min_amount?: number
          preset_amounts?: number[]
          slug?: string
          store_id?: string
          subtitle?: string | null
          title?: string | null
          updated_at?: string
          view_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "public_terminals_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      rates_cache: {
        Row: {
          chain: Database["public"]["Enums"]["chain_kind"]
          fetched_at: string
          fiat: string
          rate: number
        }
        ComputedFields: never
        Insert: {
          chain: Database["public"]["Enums"]["chain_kind"]
          fetched_at?: string
          fiat: string
          rate: number
        }
        Update: {
          chain?: Database["public"]["Enums"]["chain_kind"]
          fetched_at?: string
          fiat?: string
          rate?: number
        }
        Relationships: []
      }
      member_broadcast_recipients: {
        Row: {
          broadcast_id: string
          claimed_at: string | null
          email: string
          error: string | null
          sent_at: string | null
          status: string
          tries: number
        }
        ComputedFields: never
        Insert: {
          broadcast_id: string
          claimed_at?: string | null
          email: string
          error?: string | null
          sent_at?: string | null
          status?: string
          tries?: number
        }
        Update: {
          broadcast_id?: string
          claimed_at?: string | null
          email?: string
          error?: string | null
          sent_at?: string | null
          status?: string
          tries?: number
        }
        Relationships: [
          {
            foreignKeyName: "member_broadcast_recipients_broadcast_id_fkey"
            columns: ["broadcast_id"]
            isOneToOne: false
            referencedRelation: "member_broadcasts"
            referencedColumns: ["id"]
          },
        ]
      }
      member_broadcasts: {
        Row: {
          created_at: string
          created_by: string
          file_name: string | null
          finished_at: string | null
          html: string
          id: string
          started_at: string | null
          started_by: string | null
          status: string
          subject: string
          text_body: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          file_name?: string | null
          finished_at?: string | null
          html: string
          id?: string
          started_at?: string | null
          started_by?: string | null
          status?: string
          subject: string
          text_body: string
        }
        Update: {
          created_at?: string
          created_by?: string
          file_name?: string | null
          finished_at?: string | null
          html?: string
          id?: string
          started_at?: string | null
          started_by?: string | null
          status?: string
          subject?: string
          text_body?: string
        }
        Relationships: []
      }
      retired_txc_deposit_addresses: {
        Row: {
          address: string
          address_index: number | null
          issued_at: string
          memo: string | null
          reason: string
          retired_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          address: string
          address_index?: number | null
          issued_at: string
          memo?: string | null
          reason: string
          retired_at?: string
          user_id: string
        }
        Update: {
          address?: string
          address_index?: number | null
          issued_at?: string
          memo?: string | null
          reason?: string
          retired_at?: string
          user_id?: string
        }
        Relationships: []
      }
      security_events: {
        Row: {
          actor_id: string | null
          created_at: string
          detail: NonNullable<Json>
          id: string
          kind: string
          notified_at: string | null
          store_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          created_at?: string
          detail?: NonNullable<Json>
          id?: string
          kind: string
          notified_at?: string | null
          store_id?: string | null
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          detail?: NonNullable<Json>
          id?: string
          kind?: string
          notified_at?: string | null
          store_id?: string | null
        }
        Relationships: []
      }
      sensitive_action_codes: {
        Row: {
          action: string
          attempts: number
          code_hash: string
          consumed_at: string | null
          created_at: string
          expires_at: string
          id: string
          store_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          attempts?: number
          code_hash: string
          consumed_at?: string | null
          created_at?: string
          expires_at: string
          id?: string
          store_id?: string | null
          user_id: string
        }
        Update: {
          action?: string
          attempts?: number
          code_hash?: string
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          store_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sensitive_action_codes_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      sticker_credit_claims: {
        Row: {
          created_at: string
          invoice_id: string
          tx_hash: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          invoice_id: string
          tx_hash: string
        }
        Update: {
          created_at?: string
          invoice_id?: string
          tx_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "sticker_credit_claims_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      sticker_invoice_guards: {
        Row: {
          created_at: string
          excluded_txids: string[]
          hold_released_at: string | null
          invoice_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          excluded_txids?: string[]
          hold_released_at?: string | null
          invoice_id: string
        }
        Update: {
          created_at?: string
          excluded_txids?: string[]
          hold_released_at?: string | null
          invoice_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sticker_invoice_guards_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: true
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      store_invite_daily: {
        Row: {
          day: string
          scope: string
          sent: number
          subject_id: string
        }
        ComputedFields: never
        Insert: {
          day: string
          scope: string
          sent?: number
          subject_id: string
        }
        Update: {
          day?: string
          scope?: string
          sent?: number
          subject_id?: string
        }
        Relationships: []
      }
      store_invites: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string | null
          role: Database["public"]["Enums"]["store_member_role"]
          store_id: string
          token_hash: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          email: string
          expires_at: string
          id?: string
          invited_by?: string | null
          role?: Database["public"]["Enums"]["store_member_role"]
          store_id: string
          token_hash: string
          updated_at?: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          role?: Database["public"]["Enums"]["store_member_role"]
          store_id?: string
          token_hash?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "store_invites_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      store_members: {
        Row: {
          created_at: string
          id: string
          invited_by: string | null
          revoked_at: string | null
          revoked_by: string | null
          role: Database["public"]["Enums"]["store_member_role"]
          store_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          invited_by?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          role?: Database["public"]["Enums"]["store_member_role"]
          store_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          invited_by?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          role?: Database["public"]["Enums"]["store_member_role"]
          store_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "store_members_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      store_notification_prefs: {
        Row: {
          created_at: string
          email_address: string | null
          email_enabled: boolean
          enabled: boolean
          events: NonNullable<Json>
          id: string
          store_id: string
          telegram_chat_id: string | null
          telegram_enabled: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email_address?: string | null
          email_enabled?: boolean
          enabled?: boolean
          events?: NonNullable<Json>
          id?: string
          store_id: string
          telegram_chat_id?: string | null
          telegram_enabled?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          email_address?: string | null
          email_enabled?: boolean
          enabled?: boolean
          events?: NonNullable<Json>
          id?: string
          store_id?: string
          telegram_chat_id?: string | null
          telegram_enabled?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "store_notification_prefs_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      stores: {
        Row: {
          admin_market: string | null
          admin_notes: string | null
          admin_rep: string | null
          business_address: string | null
          business_category: string | null
          business_city: string | null
          business_country: string | null
          business_description: string | null
          business_email: string | null
          business_geocode_tried_at: string | null
          business_geocoded_at: string | null
          business_hours: string | null
          business_lat: number | null
          business_lng: number | null
          business_logo_url: string | null
          business_phone: string | null
          business_postal_code: string | null
          business_presence: string
          business_region: string | null
          created_at: string
          deactivated_at: string | null
          default_allowed_chains: string[] | null
          default_confirmations_required: number
          default_display_currency: string | null
          egiving_discount_pct: number
          egiving_enabled: boolean
          evm_address_reuse: boolean
          evm_address_rotation: boolean
          ext_ref_label: string | null
          ext_ref_mode: string
          ext_ref_required: boolean
          ext_ref_scan_mode: boolean
          fiat_currency: string
          first_listed_at: string | null
          id: string
          invoice_ttl_seconds: number
          kyc_advanced_api_key: string | null
          kyc_advanced_app_token: string | null
          kyc_advanced_provider: Database["public"]["Enums"]["kyc_provider"]
          kyc_basic_checks: string[]
          kyc_basic_require_email: boolean
          kyc_level: Database["public"]["Enums"]["kyc_level"]
          kyc_threshold_usd: number | null
          listing_visibility: string
          ln_sweep_threshold_sats: number
          mempool_accept_fast: boolean
          mempool_accept_slow: boolean
          mempool_max_usd: number | null
          name: string
          owner_id: string
          pending_usdc_payout_activates_at: string | null
          pending_usdc_payout_address_eth: string | null
          pending_usdc_payout_requested_at: string | null
          pop_rewards_enabled: boolean
          pos_custom_tenders: NonNullable<Json>
          pos_email_receipt_enabled: boolean
          pos_eod_enabled: boolean
          pos_hold_enabled: boolean
          pos_other_tender_enabled: boolean
          pos_print_signature: boolean
          pos_quick_items: NonNullable<Json>
          pos_refund_enabled: boolean
          pos_refund_reasons: string[]
          pos_require_cashier_pin: boolean
          pos_signature_enabled: boolean
          pos_tip_enabled: boolean
          pos_tip_presets_bps: number[]
          pos_void_enabled: boolean
          preferred_evm_chain: string
          receipt_address: string | null
          receipt_business_name: string | null
          receipt_email_enabled: boolean
          receipt_footer: string | null
          receipt_logo_url: string | null
          receipt_reprint_enabled: boolean
          receipt_sms_enabled: boolean
          receipt_tax_id: string | null
          tax_bps: number
          tax_mode: string
          timezone: string | null
          tsd_instant: boolean
          tsd_instant_max_usd: number | null
          updated_at: string
          url_slug: string
          usdc_payout_address_eth: string | null
          webhook_secret: string | null
          webhook_secret_hash: string | null
          webhook_url: string | null
          website: string | null
        }
        ComputedFields: never
        Insert: {
          admin_market?: string | null
          admin_notes?: string | null
          admin_rep?: string | null
          business_address?: string | null
          business_category?: string | null
          business_city?: string | null
          business_country?: string | null
          business_description?: string | null
          business_email?: string | null
          business_geocode_tried_at?: string | null
          business_geocoded_at?: string | null
          business_hours?: string | null
          business_lat?: number | null
          business_lng?: number | null
          business_logo_url?: string | null
          business_phone?: string | null
          business_postal_code?: string | null
          business_presence?: string
          business_region?: string | null
          created_at?: string
          deactivated_at?: string | null
          default_allowed_chains?: string[] | null
          default_confirmations_required?: number
          default_display_currency?: string | null
          egiving_discount_pct?: number
          egiving_enabled?: boolean
          evm_address_reuse?: boolean
          evm_address_rotation?: boolean
          ext_ref_label?: string | null
          ext_ref_mode?: string
          ext_ref_required?: boolean
          ext_ref_scan_mode?: boolean
          fiat_currency?: string
          first_listed_at?: string | null
          id?: string
          invoice_ttl_seconds?: number
          kyc_advanced_api_key?: string | null
          kyc_advanced_app_token?: string | null
          kyc_advanced_provider?: Database["public"]["Enums"]["kyc_provider"]
          kyc_basic_checks?: string[]
          kyc_basic_require_email?: boolean
          kyc_level?: Database["public"]["Enums"]["kyc_level"]
          kyc_threshold_usd?: number | null
          listing_visibility?: string
          ln_sweep_threshold_sats?: number
          mempool_accept_fast?: boolean
          mempool_accept_slow?: boolean
          mempool_max_usd?: number | null
          name: string
          owner_id: string
          pending_usdc_payout_activates_at?: string | null
          pending_usdc_payout_address_eth?: string | null
          pending_usdc_payout_requested_at?: string | null
          pop_rewards_enabled?: boolean
          pos_custom_tenders?: NonNullable<Json>
          pos_email_receipt_enabled?: boolean
          pos_eod_enabled?: boolean
          pos_hold_enabled?: boolean
          pos_other_tender_enabled?: boolean
          pos_print_signature?: boolean
          pos_quick_items?: NonNullable<Json>
          pos_refund_enabled?: boolean
          pos_refund_reasons?: string[]
          pos_require_cashier_pin?: boolean
          pos_signature_enabled?: boolean
          pos_tip_enabled?: boolean
          pos_tip_presets_bps?: number[]
          pos_void_enabled?: boolean
          preferred_evm_chain?: string
          receipt_address?: string | null
          receipt_business_name?: string | null
          receipt_email_enabled?: boolean
          receipt_footer?: string | null
          receipt_logo_url?: string | null
          receipt_reprint_enabled?: boolean
          receipt_sms_enabled?: boolean
          receipt_tax_id?: string | null
          tax_bps?: number
          tax_mode?: string
          timezone?: string | null
          tsd_instant?: boolean
          tsd_instant_max_usd?: number | null
          updated_at?: string
          url_slug?: string
          usdc_payout_address_eth?: string | null
          webhook_secret?: string | null
          webhook_secret_hash?: string | null
          webhook_url?: string | null
          website?: string | null
        }
        Update: {
          admin_market?: string | null
          admin_notes?: string | null
          admin_rep?: string | null
          business_address?: string | null
          business_category?: string | null
          business_city?: string | null
          business_country?: string | null
          business_description?: string | null
          business_email?: string | null
          business_geocode_tried_at?: string | null
          business_geocoded_at?: string | null
          business_hours?: string | null
          business_lat?: number | null
          business_lng?: number | null
          business_logo_url?: string | null
          business_phone?: string | null
          business_postal_code?: string | null
          business_presence?: string
          business_region?: string | null
          created_at?: string
          deactivated_at?: string | null
          default_allowed_chains?: string[] | null
          default_confirmations_required?: number
          default_display_currency?: string | null
          egiving_discount_pct?: number
          egiving_enabled?: boolean
          evm_address_reuse?: boolean
          evm_address_rotation?: boolean
          ext_ref_label?: string | null
          ext_ref_mode?: string
          ext_ref_required?: boolean
          ext_ref_scan_mode?: boolean
          fiat_currency?: string
          first_listed_at?: string | null
          id?: string
          invoice_ttl_seconds?: number
          kyc_advanced_api_key?: string | null
          kyc_advanced_app_token?: string | null
          kyc_advanced_provider?: Database["public"]["Enums"]["kyc_provider"]
          kyc_basic_checks?: string[]
          kyc_basic_require_email?: boolean
          kyc_level?: Database["public"]["Enums"]["kyc_level"]
          kyc_threshold_usd?: number | null
          listing_visibility?: string
          ln_sweep_threshold_sats?: number
          mempool_accept_fast?: boolean
          mempool_accept_slow?: boolean
          mempool_max_usd?: number | null
          name?: string
          owner_id?: string
          pending_usdc_payout_activates_at?: string | null
          pending_usdc_payout_address_eth?: string | null
          pending_usdc_payout_requested_at?: string | null
          pop_rewards_enabled?: boolean
          pos_custom_tenders?: NonNullable<Json>
          pos_email_receipt_enabled?: boolean
          pos_eod_enabled?: boolean
          pos_hold_enabled?: boolean
          pos_other_tender_enabled?: boolean
          pos_print_signature?: boolean
          pos_quick_items?: NonNullable<Json>
          pos_refund_enabled?: boolean
          pos_refund_reasons?: string[]
          pos_require_cashier_pin?: boolean
          pos_signature_enabled?: boolean
          pos_tip_enabled?: boolean
          pos_tip_presets_bps?: number[]
          pos_void_enabled?: boolean
          preferred_evm_chain?: string
          receipt_address?: string | null
          receipt_business_name?: string | null
          receipt_email_enabled?: boolean
          receipt_footer?: string | null
          receipt_logo_url?: string | null
          receipt_reprint_enabled?: boolean
          receipt_sms_enabled?: boolean
          receipt_tax_id?: string | null
          tax_bps?: number
          tax_mode?: string
          timezone?: string | null
          tsd_instant?: boolean
          tsd_instant_max_usd?: number | null
          updated_at?: string
          url_slug?: string
          usdc_payout_address_eth?: string | null
          webhook_secret?: string | null
          webhook_secret_hash?: string | null
          webhook_url?: string | null
          website?: string | null
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          canceled_at: string | null
          chosen_plan_at: string | null
          chosen_plan_id: string | null
          chosen_plan_source: string | null
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          free_tier_metric: string | null
          free_tier_started_at: string
          grace_period_ends_at: string | null
          id: string
          last_charged_at: string | null
          plan_id: string
          status: string
          terminal_kit_ordered_at: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          canceled_at?: string | null
          chosen_plan_at?: string | null
          chosen_plan_id?: string | null
          chosen_plan_source?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          free_tier_metric?: string | null
          free_tier_started_at?: string
          grace_period_ends_at?: string | null
          id?: string
          last_charged_at?: string | null
          plan_id?: string
          status?: string
          terminal_kit_ordered_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          canceled_at?: string | null
          chosen_plan_at?: string | null
          chosen_plan_id?: string | null
          chosen_plan_source?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          free_tier_metric?: string | null
          free_tier_started_at?: string
          grace_period_ends_at?: string | null
          id?: string
          last_charged_at?: string | null
          plan_id?: string
          status?: string
          terminal_kit_ordered_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_chosen_plan_id_fkey"
            columns: ["chosen_plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
        ]
      }
      suppressed_emails: {
        Row: {
          created_at: string
          email: string
          id: string
          metadata: Json | null
          reason: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          id?: string
          metadata?: Json | null
          reason: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          metadata?: Json | null
          reason?: string
        }
        Relationships: []
      }
      tangem_pay_intents: {
        Row: {
          amount_usdc_units: number
          broadcast_tx_hash: string | null
          card_address: string
          card_id: string | null
          card_public_key: string
          chain_id: number
          created_at: string
          error_message: string | null
          expires_at: string
          id: string
          invoice_id: string
          merchant_payout_address: string
          onchain_nonce: number
          signature_hex: string | null
          signed_raw_tx: string | null
          status: Database["public"]["Enums"]["tangem_pay_intent_status"]
          store_id: string
          tx_hash_to_sign: string
          unsigned_tx_json: NonNullable<Json>
          updated_at: string
          usdc_contract: string
        }
        ComputedFields: never
        Insert: {
          amount_usdc_units: number
          broadcast_tx_hash?: string | null
          card_address: string
          card_id?: string | null
          card_public_key: string
          chain_id?: number
          created_at?: string
          error_message?: string | null
          expires_at?: string
          id?: string
          invoice_id: string
          merchant_payout_address: string
          onchain_nonce: number
          signature_hex?: string | null
          signed_raw_tx?: string | null
          status?: Database["public"]["Enums"]["tangem_pay_intent_status"]
          store_id: string
          tx_hash_to_sign: string
          unsigned_tx_json: NonNullable<Json>
          updated_at?: string
          usdc_contract: string
        }
        Update: {
          amount_usdc_units?: number
          broadcast_tx_hash?: string | null
          card_address?: string
          card_id?: string | null
          card_public_key?: string
          chain_id?: number
          created_at?: string
          error_message?: string | null
          expires_at?: string
          id?: string
          invoice_id?: string
          merchant_payout_address?: string
          onchain_nonce?: number
          signature_hex?: string | null
          signed_raw_tx?: string | null
          status?: Database["public"]["Enums"]["tangem_pay_intent_status"]
          store_id?: string
          tx_hash_to_sign?: string
          unsigned_tx_json?: NonNullable<Json>
          updated_at?: string
          usdc_contract?: string
        }
        Relationships: [
          {
            foreignKeyName: "tangem_pay_intents_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tangem_pay_intents_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      telegram_bind_codes: {
        Row: {
          code: string
          consumed_at: string | null
          created_at: string
          expires_at: string
          store_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          code: string
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          store_id?: string | null
          user_id: string
        }
        Update: {
          code?: string
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          store_id?: string | null
          user_id?: string
        }
        Relationships: []
      }
      terminal_pairing_codes: {
        Row: {
          code: string
          consumed_at: string | null
          consumed_terminal_id: string | null
          created_at: string
          expires_at: string
          id: string
          label: string
          store_id: string
        }
        ComputedFields: never
        Insert: {
          code: string
          consumed_at?: string | null
          consumed_terminal_id?: string | null
          created_at?: string
          expires_at: string
          id?: string
          label?: string
          store_id: string
        }
        Update: {
          code?: string
          consumed_at?: string | null
          consumed_terminal_id?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          label?: string
          store_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "terminal_pairing_codes_consumed_terminal_id_fkey"
            columns: ["consumed_terminal_id"]
            isOneToOne: false
            referencedRelation: "terminals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "terminal_pairing_codes_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      terminals: {
        Row: {
          app_version: string | null
          created_at: string
          device_android_id: string | null
          device_model: string | null
          device_serial: string | null
          geoip_updated_at: string | null
          hmac_secret_hash: string
          id: string
          label: string
          last_seen_at: string | null
          last_seen_city: string | null
          last_seen_country: string | null
          last_seen_ip: unknown
          last_seen_lat: number | null
          last_seen_lng: number | null
          revoked_at: string | null
          store_id: string
        }
        ComputedFields: never
        Insert: {
          app_version?: string | null
          created_at?: string
          device_android_id?: string | null
          device_model?: string | null
          device_serial?: string | null
          geoip_updated_at?: string | null
          hmac_secret_hash: string
          id?: string
          label?: string
          last_seen_at?: string | null
          last_seen_city?: string | null
          last_seen_country?: string | null
          last_seen_ip?: unknown
          last_seen_lat?: number | null
          last_seen_lng?: number | null
          revoked_at?: string | null
          store_id: string
        }
        Update: {
          app_version?: string | null
          created_at?: string
          device_android_id?: string | null
          device_model?: string | null
          device_serial?: string | null
          geoip_updated_at?: string | null
          hmac_secret_hash?: string
          id?: string
          label?: string
          last_seen_at?: string | null
          last_seen_city?: string | null
          last_seen_country?: string | null
          last_seen_ip?: unknown
          last_seen_lat?: number | null
          last_seen_lng?: number | null
          revoked_at?: string | null
          store_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "terminals_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      transactions: {
        Row: {
          amount: number
          block_height: number | null
          confirmations: number
          confirmed_at: string | null
          first_seen_at: string
          id: string
          invoice_id: string
          raw: Json | null
          token_symbol: string | null
          tx_hash: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          block_height?: number | null
          confirmations?: number
          confirmed_at?: string | null
          first_seen_at?: string
          id?: string
          invoice_id: string
          raw?: Json | null
          token_symbol?: string | null
          tx_hash: string
        }
        Update: {
          amount?: number
          block_height?: number | null
          confirmations?: number
          confirmed_at?: string | null
          first_seen_at?: string
          id?: string
          invoice_id?: string
          raw?: Json | null
          token_symbol?: string | null
          tx_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "transactions_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      txc_credit_ledger: {
        Row: {
          amount_txc: number
          created_at: string
          id: string
          kind: string
          notes: string | null
          reference: string | null
          txc_usd_rate: number | null
          usd_value: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_txc: number
          created_at?: string
          id?: string
          kind: string
          notes?: string | null
          reference?: string | null
          txc_usd_rate?: number | null
          usd_value?: number | null
          user_id: string
        }
        Update: {
          amount_txc?: number
          created_at?: string
          id?: string
          kind?: string
          notes?: string | null
          reference?: string | null
          txc_usd_rate?: number | null
          usd_value?: number | null
          user_id?: string
        }
        Relationships: []
      }
      txc_deposit_addresses: {
        Row: {
          address: string
          address_index: number | null
          created_at: string
          memo: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          address: string
          address_index?: number | null
          created_at?: string
          memo?: string | null
          user_id: string
        }
        Update: {
          address?: string
          address_index?: number | null
          created_at?: string
          memo?: string | null
          user_id?: string
        }
        Relationships: []
      }
      unmatched_payments: {
        Row: {
          address: string
          amount: number
          block_height: number | null
          block_time: string | null
          chain: string
          confirmations: number
          created_at: string
          dismissed_at: string | null
          id: string
          reason: string
          resolved_at: string | null
          resolved_by: string | null
          resolved_invoice_id: string | null
          store_id: string
          token_symbol: string | null
          tx_hash: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address: string
          amount: number
          block_height?: number | null
          block_time?: string | null
          chain: string
          confirmations?: number
          created_at?: string
          dismissed_at?: string | null
          id?: string
          reason?: string
          resolved_at?: string | null
          resolved_by?: string | null
          resolved_invoice_id?: string | null
          store_id: string
          token_symbol?: string | null
          tx_hash: string
          updated_at?: string
        }
        Update: {
          address?: string
          amount?: number
          block_height?: number | null
          block_time?: string | null
          chain?: string
          confirmations?: number
          created_at?: string
          dismissed_at?: string | null
          id?: string
          reason?: string
          resolved_at?: string | null
          resolved_by?: string | null
          resolved_invoice_id?: string | null
          store_id?: string
          token_symbol?: string | null
          tx_hash?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "unmatched_payments_resolved_invoice_id_fkey"
            columns: ["resolved_invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "unmatched_payments_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      usage_counters: {
        Row: {
          created_at: string
          id: string
          invoice_count: number
          period_end: string | null
          period_start: string
          updated_at: string
          user_id: string
          volume_usd: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          invoice_count?: number
          period_end?: string | null
          period_start: string
          updated_at?: string
          user_id: string
          volume_usd?: number
        }
        Update: {
          created_at?: string
          id?: string
          invoice_count?: number
          period_end?: string | null
          period_start?: string
          updated_at?: string
          user_id?: string
          volume_usd?: number
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          revoked_at: string | null
          revoked_by: string | null
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          revoked_at?: string | null
          revoked_by?: string | null
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          revoked_at?: string | null
          revoked_by?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      wallet_accounts: {
        Row: {
          chain: string
          first_seen_at: string
          last_login_at: string
          user_id: string
          wallet_address: string
        }
        ComputedFields: never
        Insert: {
          chain?: string
          first_seen_at?: string
          last_login_at?: string
          user_id: string
          wallet_address: string
        }
        Update: {
          chain?: string
          first_seen_at?: string
          last_login_at?: string
          user_id?: string
          wallet_address?: string
        }
        Relationships: []
      }
      wallet_link_codes: {
        Row: {
          allow_new_wallet: boolean
          code_hash: string
          created_at: string
          created_by: string
          expires_at: string
          id: string
          store_id: string
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          allow_new_wallet?: boolean
          code_hash: string
          created_at?: string
          created_by: string
          expires_at: string
          id?: string
          store_id: string
          used_at?: string | null
        }
        Update: {
          allow_new_wallet?: boolean
          code_hash?: string
          created_at?: string
          created_by?: string
          expires_at?: string
          id?: string
          store_id?: string
          used_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "wallet_link_codes_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      wallet_link_sales_nonces: {
        Row: {
          created_at: string
          expires_at: string
          nonce_hash: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          nonce_hash: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          nonce_hash?: string
        }
        Relationships: []
      }
      wallet_login_challenges: {
        Row: {
          browser_binding_hash: string | null
          consumed_at: string | null
          created_at: string
          expires_at: string
          id: string
          ip_address: string | null
          nonce: string
          one_time_token: string | null
          signable_message: string | null
          signature: string | null
          signed_at: string | null
          status: Database["public"]["Enums"]["wallet_challenge_status"]
          user_agent: string | null
          wallet_address: string | null
        }
        ComputedFields: never
        Insert: {
          browser_binding_hash?: string | null
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          ip_address?: string | null
          nonce: string
          one_time_token?: string | null
          signable_message?: string | null
          signature?: string | null
          signed_at?: string | null
          status?: Database["public"]["Enums"]["wallet_challenge_status"]
          user_agent?: string | null
          wallet_address?: string | null
        }
        Update: {
          browser_binding_hash?: string | null
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          ip_address?: string | null
          nonce?: string
          one_time_token?: string | null
          signable_message?: string | null
          signature?: string | null
          signed_at?: string | null
          status?: Database["public"]["Enums"]["wallet_challenge_status"]
          user_agent?: string | null
          wallet_address?: string | null
        }
        Relationships: []
      }
      watcher_cursors: {
        Row: {
          chain: string
          last_error: string | null
          last_height: number
          last_run_at: string
          last_status: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          chain: string
          last_error?: string | null
          last_height?: number
          last_run_at?: string
          last_status?: string | null
          updated_at?: string
        }
        Update: {
          chain?: string
          last_error?: string | null
          last_height?: number
          last_run_at?: string
          last_status?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      webhook_deliveries: {
        Row: {
          attempt: number
          created_at: string
          delivered_at: string | null
          event_type: string | null
          id: string
          invoice_id: string
          next_retry_at: string | null
          payload: NonNullable<Json>
          response_body: string | null
          signature: string | null
          status_code: number | null
          store_id: string | null
          url: string
        }
        ComputedFields: never
        Insert: {
          attempt?: number
          created_at?: string
          delivered_at?: string | null
          event_type?: string | null
          id?: string
          invoice_id: string
          next_retry_at?: string | null
          payload: NonNullable<Json>
          response_body?: string | null
          signature?: string | null
          status_code?: number | null
          store_id?: string | null
          url: string
        }
        Update: {
          attempt?: number
          created_at?: string
          delivered_at?: string | null
          event_type?: string | null
          id?: string
          invoice_id?: string
          next_retry_at?: string | null
          payload?: NonNullable<Json>
          response_body?: string | null
          signature?: string | null
          status_code?: number | null
          store_id?: string | null
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "webhook_deliveries_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      activate_fast_sticker: {
        Args: { _id: string; _manager: string }
        Returns: string
      }
      admin_mfa_ok: { Args: Record<PropertyKey, never>; Returns: boolean }
      api_rate_hit: { Args: { _key_id: string }; Returns: number }
      api_store_rate_hit: { Args: { _store_id: string }; Returns: number }
      apply_nectargive_snapshot: {
        Args: { _approved?: boolean; _snapshot: Json }
        Returns: Json
      }
      claim_member_broadcast_batch: {
        Args: {
          _broadcast_id: string
          _limit: number
        }
        Returns: {
          email: string
        }[]
      }
      member_broadcast_counts: {
        Args: {
          _broadcast_ids: string[]
        }
        Returns: {
          broadcast_id: string
          n: number
          status: string
        }[]
      }
      bump_public_rate: {
        Args: {
          _bucket: string
          _subject_hash: string
          _window_seconds: number
        }
        Returns: number
      }
      cancel_donation_address_change: {
        Args: { _actor: string; _address: string }
        Returns: boolean
      }
      claim_address_index: { Args: { _config_id: string }; Returns: number }
      claim_wallet_link_sales_nonce: {
        Args: { _expires_at: string; _nonce_hash: string }
        Returns: boolean
      }
      create_sticker_invoice: {
        Args: { _amount: number; _code: string; _excluded: string[] }
        Returns: string
      }
      donation_removal_stats: { Args: { _snapshot: Json }; Returns: Json }
      donation_settlement_recipients: {
        Args: { _addresses: string[]; _invoice: string }
        Returns: {
          address: string
          kind: string
        }[]
      }
      email_domain_blocked: { Args: { _email: string }; Returns: boolean }
      fast_enrollment_coin_taken: {
        Args: { _coin_id: string }
        Returns: boolean
      }
      fast_enrollment_ip_recent: {
        Args: { _ip: string; _minutes: number }
        Returns: number
      }
      get_merchant_map_pins: {
        Args: Record<PropertyKey, never>
        Returns: {
          address: string
          category: string
          city: string
          country: string
          description: string
          lat: number
          listing_visibility: string
          lng: number
          logo_url: string
          name: string
          store_id: string
          website: string
        }[]
      }
      get_public_directory: { Args: { _since?: string }; Returns: Json }
      claim_give_sale_shares: {
        Args: { _invoice_ids?: string[]; _limit: number }
        Returns: {
          attempts: number
          invoice_id: string
        }[]
      }
      get_public_egiving_causes: {
        Args: Record<PropertyKey, never>
        Returns: {
          address: string
          blurb: string
          city: string
          code: string
          featured: boolean
          name: string
        }[]
      }
      get_public_sticker: { Args: { _code: string }; Returns: Json }
      give_overview: {
        Args: { _from?: string; _store?: string }
        Returns: Json
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      increment_affiliate_click: { Args: { _code: string }; Returns: undefined }
      invoice_email_quota_hit: {
        Args: { _store_id: string }
        Returns: {
          allowed: boolean
          cap: number
          first_refusal: boolean
        }[]
      }
      invoice_email_recipient_quota_hit: {
        Args: { _recipient: string; _store_id: string }
        Returns: {
          allowed: boolean
          cap: number
          first_refusal: boolean
          first_warning: boolean
          recipient_limited: boolean
        }[]
      }
      invoice_email_store_allowance: {
        Args: { _confirmed_at: string; _created_at: string }
        Returns: number
      }
      is_active_caller: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_active_user: { Args: { _user_id: string }; Returns: boolean }
      is_subscription_active: { Args: { _user_id: string }; Returns: boolean }
      mfa_ok: { Args: Record<PropertyKey, never>; Returns: boolean }
      next_txc_deposit_index: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      owns_store: { Args: { _store_id: string }; Returns: boolean }
      promote_due_chain_keys: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      promote_due_donation_addresses: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      purge_expired_wallet_challenges: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      record_give_sync_rejection: {
        Args: { _partner: string; _status: number }
        Returns: undefined
      }
      release_idle_sticker_hold: {
        Args: { _invoice: string }
        Returns: boolean
      }
      review_donation_snapshot: {
        Args: { _actor: string; _approve: boolean; _id: string }
        Returns: Json
      }
      review_fast_enrollment: {
        Args: { _action: string; _actor: string; _id: string; _manager: string }
        Returns: undefined
      }
      revoke_user_sessions: { Args: { _user_id: string }; Returns: number }
      rotate_store_webhook_secret: {
        Args: { _actor: string; _secret: string; _store_id: string }
        Returns: undefined
      }
      set_card_partner_secret: {
        Args: {
          _actor: string
          _fingerprint: string
          _partner_id: string
          _secret: string
        }
        Returns: undefined
      }
      store_access_level: { Args: { _store_id: string }; Returns: number }
      store_invite_quota_hit: {
        Args: { _inviter: string; _store_ids: string[] }
        Returns: {
          allowed: boolean
          cap: number
          reason: string
        }[]
      }
      store_slugify: { Args: { _name: string }; Returns: string }
      txc_balance: { Args: { _user_id: string }; Returns: number }
      wallet_link_sales_for_addresses: {
        Args: {
          _addresses: string[]
          _chains: string[]
          _evm?: boolean
          _store_id: string
        }
        Returns: {
          highest_paid_address: string
          highest_paid_index: number
          paid_count: number
        }[]
      }
    }
    Enums: {
      app_role: "admin" | "merchant"
      chain_kind:
        | "btc"
        | "eth"
        | "base"
        | "txc"
        | "doge"
        | "isk"
        | "zcu"
        | "tron"
        | "sol"
        | "bsc"
        | "ltc"
        | "bch"
        | "dash"
        | "lightning"
      invoice_status:
        | "pending"
        | "detected"
        | "confirmed"
        | "underpaid"
        | "overpaid"
        | "expired"
        | "cancelled"
        | "failed"
      kyc_level: "none" | "basic" | "advanced"
      kyc_provider: "none" | "sumsub" | "persona" | "didit" | "veriff"
      kyc_status: "not_required" | "pending" | "passed" | "failed"
      store_member_role: "viewer" | "manager" | "admin"
      tangem_pay_intent_status:
        | "pending"
        | "signed"
        | "broadcast"
        | "confirmed"
        | "failed"
        | "expired"
      wallet_challenge_status: "pending" | "signed" | "consumed" | "expired"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "merchant"],
      chain_kind: [
        "btc",
        "eth",
        "base",
        "txc",
        "doge",
        "isk",
        "zcu",
        "tron",
        "sol",
        "bsc",
        "ltc",
        "bch",
        "dash",
        "lightning",
      ],
      invoice_status: [
        "pending",
        "detected",
        "confirmed",
        "underpaid",
        "overpaid",
        "expired",
        "cancelled",
        "failed",
      ],
      kyc_level: ["none", "basic", "advanced"],
      kyc_provider: ["none", "sumsub", "persona", "didit", "veriff"],
      kyc_status: ["not_required", "pending", "passed", "failed"],
      store_member_role: ["viewer", "manager", "admin"],
      tangem_pay_intent_status: [
        "pending",
        "signed",
        "broadcast",
        "confirmed",
        "failed",
        "expired",
      ],
      wallet_challenge_status: ["pending", "signed", "consumed", "expired"],
    },
  },
} as const
